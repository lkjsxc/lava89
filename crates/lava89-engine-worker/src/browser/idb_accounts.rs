//! One transaction binds account reads/writes to a checked durable revision.
use lava89_core::engine::{
    account_storage::{self, Failure, Loaded, NoteAuthority, Read, Revision},
    accounts::secret::SecretText,
    dm::drafts,
};
use std::{cell::RefCell, rc::Rc};
use wasm_bindgen::{JsCast, JsValue, closure::Closure};
use web_sys::{AbortSignal, IdbDatabase, IdbRequest, IdbTransaction, IdbTransactionMode};
type Handler = Closure<dyn FnMut(web_sys::Event)>;

pub struct NoteCache {
    pub records: Vec<lava89_core::cache::Record>,
    pub access: lava89_core::cache::durable::Access,
}
pub enum Change {
    Load,
    NoteOutbox {
        expected: NoteAuthority,
        rows: Vec<(String, String)>,
        cache: Option<Box<NoteCache>>,
    },
    Commit {
        expected: Revision,
        saved: Option<SecretText>,
        removals: Vec<(String, Option<String>)>,
    },
}
pub enum Reply {
    Loaded(Loaded, NoteAuthority),
    Committed(NoteAuthority),
    NoteOutbox(
        NoteAuthority,
        Vec<lava89_core::engine::network::note_outbox::Status>,
        Vec<(String, String)>,
    ),
}
struct Cleanup {
    tx: IdbTransaction,
    request: IdbRequest,
    _handlers: Vec<Handler>,
}
impl Drop for Cleanup {
    fn drop(&mut self) {
        self.request.set_onsuccess(None);
        self.tx.set_oncomplete(None);
        self.tx.set_onabort(None);
        let _ = self.tx.abort();
    }
}
pub async fn run(
    db: &IdbDatabase,
    mut change: Change,
    signal: &AbortSignal,
) -> Result<Reply, Failure> {
    super::abort::check(Some(signal)).map_err(|_| Failure::Unavailable)?;
    let _authority = if matches!(change, Change::Load) {
        None
    } else {
        super::idb_authority::writer(db, Some(signal))
            .await
            .map_err(|_| Failure::Unavailable)?
    };
    let mode = if matches!(change, Change::Load) {
        IdbTransactionMode::Readonly
    } else {
        IdbTransactionMode::Readwrite
    };
    let stores = js_sys::Array::of1(&"kv".into());
    let cache = match &mut change {
        Change::NoteOutbox { cache, .. } => cache.take(),
        _ => None,
    };
    if cache.is_some() {
        stores.push(&"events".into());
    }
    let tx = db
        .transaction_with_str_sequence_and_mode(&stores, mode)
        .map_err(|_| Failure::Unavailable)?;
    let store = tx.object_store("kv").map_err(|_| Failure::Unavailable)?;
    let note_rows = match &change {
        Change::NoteOutbox { rows, .. } => rows
            .iter()
            .map(|(key, _)| {
                store
                    .get(&key.as_str().into())
                    .map_err(|_| Failure::Unavailable)
            })
            .collect::<Result<Vec<_>, _>>()?,
        _ => vec![],
    };
    let accounts = super::idb_account_value::Record::read(&store, account_storage::ACCOUNTS_KEY)?;
    let generation = super::idb_account_value::Record::read(&store, drafts::GENERATION_KEY)?;
    let revision = super::idb_account_value::Record::read(&store, account_storage::REVISION_KEY)?;
    let request = revision.key.clone();
    // Account conflicts abort both writes. Keep the event handlers until completion.
    let _writes = cache
        .map(|cache| {
            super::idb_retention::write(&tx, &cache.records, &cache.access).map_err(|_| {
                let _ = tx.abort();
                Failure::Unavailable
            })
        })
        .transpose()?;
    let outcome = Rc::new(RefCell::new(None));
    let mut handlers = Vec::new();
    let done = js_sys::Promise::new(&mut |resolve, reject| {
        let complete = Handler::new(move |_| {
            let _ = resolve.call0(&JsValue::NULL);
        });
        let abort = Handler::new(move |_| {
            let _ = reject.call0(&JsValue::NULL);
        });
        tx.set_oncomplete(Some(complete.as_ref().unchecked_ref()));
        tx.set_onabort(Some(abort.as_ref().unchecked_ref()));
        handlers.extend([complete, abort]);
    });
    let step_tx = tx.clone();
    let step_signal = signal.clone();
    let step_outcome = outcome.clone();
    let step = Handler::new(move |_| {
        let result = (|| {
            if step_signal.aborted() {
                return Err(Failure::Unavailable);
            }
            let (loaded, mut authority) =
                super::idb_account_value::load(&accounts, &revision, &generation)?;
            match &change {
                Change::Load => Ok(Reply::Loaded(loaded, authority)),
                Change::NoteOutbox { expected, rows, .. } => {
                    expected.check(&authority)?;
                    let mut settled = vec![];
                    let mut redirects = vec![];
                    for ((key, update), request) in rows.iter().zip(&note_rows) {
                        let account =
                            lava89_core::engine::network::note_outbox::storage_account(key)
                                .ok_or(Failure::Unavailable)?;
                        if !loaded.accounts.entries.iter().any(|entry| {
                            entry.pubkey == account
                                && matches!(entry.signer.as_str(), "local" | "extension" | "remote")
                        }) {
                            return Err(Failure::Conflict);
                        }
                        let value = request.result().map_err(|_| Failure::Unavailable)?;
                        let current = value.as_string();
                        if !value.is_undefined() && current.is_none() {
                            return Err(Failure::Unavailable);
                        }
                        let merged = lava89_core::engine::network::note_outbox::merge(
                            current.as_deref(),
                            update,
                        )
                        .ok_or(Failure::Unavailable)?;
                        store
                            .put_with_key(&merged.raw.into(), &key.as_str().into())
                            .map_err(|_| Failure::Unavailable)?;
                        settled.extend(merged.settled);
                        redirects.extend(merged.redirects);
                    }
                    Ok(Reply::NoteOutbox(authority, settled, redirects))
                }
                Change::Commit {
                    expected,
                    saved,
                    removals,
                } => {
                    if saved.is_none() && !removals.is_empty() {
                        return Err(Failure::Unavailable);
                    }
                    let next = expected.compare(loaded.revision, saved.is_some())?;
                    if let Some(saved) = saved {
                        // Validate before queuing any write; discard the temporary decoded copy.
                        account_storage::load(Read::Text(saved), Read::Text(&next.encoded()))?;
                        store
                            .put_with_key(
                                &JsValue::from_str(saved),
                                &account_storage::ACCOUNTS_KEY.into(),
                            )
                            .map_err(|_| Failure::Unavailable)?;
                        store
                            .put_with_key(
                                &next.encoded().into(),
                                &account_storage::REVISION_KEY.into(),
                            )
                            .map_err(|_| Failure::Unavailable)?;
                        for (key, value) in removals {
                            if key == drafts::GENERATION_KEY {
                                authority.removal_generation = Ok(value.clone());
                            }
                            match value {
                                Some(value) => {
                                    store
                                        .put_with_key(&value.as_str().into(), &key.as_str().into())
                                        .map_err(|_| Failure::Unavailable)?;
                                }
                                None => {
                                    store
                                        .delete(&key.as_str().into())
                                        .map_err(|_| Failure::Unavailable)?;
                                }
                            }
                        }
                    }
                    authority.revision = next;
                    Ok(Reply::Committed(authority))
                }
            }
        })();
        let failed = result.is_err();
        *step_outcome.borrow_mut() = Some(result);
        if failed {
            let _ = step_tx.abort();
        }
    });
    request.set_onsuccess(Some(step.as_ref().unchecked_ref()));
    handlers.push(step);
    let cleanup = Cleanup {
        tx: tx.clone(),
        request,
        _handlers: handlers,
    };
    let stop_tx = tx.clone();
    let abort = super::abort::listen(signal, move || {
        let _ = stop_tx.abort();
    })
    .map_err(|_| Failure::Unavailable)?;
    let timeout_tx = tx.clone();
    let committed = super::promise::bounded_ms_for(
        done,
        15_000,
        "storage transaction timed out",
        move || {
            let _ = timeout_tx.abort();
        },
        Some(signal),
    )
    .await;
    drop(abort);
    drop(cleanup);
    let result = outcome
        .borrow_mut()
        .take()
        .unwrap_or(Err(Failure::Unavailable));
    if committed.is_err() {
        return Err(result.err().unwrap_or(Failure::Unavailable));
    }
    result
}
