//! Commit exact signed bodies before any publication frame.
use super::*;
use crate::browser::idb_accounts::{self, Change};
use lava89_core::engine::{
    account_storage::{Failure, NoteAuthority},
    accounts::Accounts,
    network::note_outbox::{storage_key, valid_key},
    wire::{Input as W, Session, actions::Action},
};
#[path = "worker_note_admission.rs"]
mod admission;
pub(super) use admission::{admit, authorize, cancel, detach};
#[path = "worker_note_handoff.rs"]
mod handoff;
#[path = "worker_note_ownership.rs"]
mod ownership;

#[derive(Default)]
pub(super) struct Writer {
    pub(super) authority: Option<NoteAuthority>,
    pub(super) restart: Option<js_sys::Function>,
    busy: bool,
    next: u64,
    delivery: ownership::DeliveryOwners,
    admissions: admission::Admissions,
}

impl Writer {
    pub(super) fn release_delivery(&mut self) {
        self.delivery = Default::default();
        self.admissions.reset();
    }
}

pub(super) async fn read(
    db: &web_sys::IdbDatabase,
    accounts: &Accounts,
    signal: &web_sys::AbortSignal,
) -> Result<Vec<(String, String)>, String> {
    let mut rows = vec![];
    let mut bytes = 0;
    for entry in &accounts.entries {
        if signal.aborted() {
            return Err("outbox load stopped".into());
        }
        if let Some(raw) = idb::kv_get(db, &storage_key(&entry.pubkey)).await? {
            bytes += raw.len();
            if bytes > 32 * 1024 * 1024 {
                return Err("outbox load exceeded bound".into());
            }
            rows.push((entry.pubkey.clone(), raw));
        }
    }
    Ok(rows)
}

fn publish(input: &W) -> Option<(&str, &str, &str)> {
    use lava89_core::engine::wire::actions::Publish;
    let W::Act {
        req,
        action:
            Action::Publish {
                account,
                what:
                    Publish::Note {
                        note_key: Some(key),
                        ..
                    },
            },
    } = input
    else {
        return None;
    };
    Some((req, account, key))
}

pub(super) fn key(input: &W) -> Option<String> {
    publish(input).map(|(_, _, key)| key.to_owned())
}

pub(super) fn input(h: &mut Host, client: u64, input: &W) -> bool {
    if handoff::receive(h, client, input) {
        return true;
    }
    let now = h.time();
    match input {
        W::NoteOutbox(query) => {
            let account = &query.account;
            let keys: Vec<_> = query
                .keys
                .iter()
                .take(128)
                // A remounted composer may query while the original act owns this key.
                // Leave its watch open until the write commits or actually disappears.
                .filter(|key| {
                    valid_key(key)
                        && !admission::waiting(h, account, key)
                        && !h.engine.note_key_in_flight(account, key)
                })
                .cloned()
                .collect();
            h.scope.direct(
                client,
                &Session::note_outbox(account, keys, &h.engine.network.note_outbox),
            );
        }
        W::NoteDiscard(d) => {
            if valid_key(&d.key) {
                admission::discard(h, &d.account, &d.key);
                h.engine.discard_signed_note(&d.account, &d.key, now);
            }
        }
        W::NoteWake(w) => match (&w.account, &w.key) {
            (Some(account), Some(key)) if valid_key(key) => {
                h.engine.retry_signed_note(account, key, now)
            }
            (None, None) => h.engine.wake_note_outbox(now, w.online),
            _ => {}
        },
        _ => {
            if let Some((req, account, key)) = publish(input)
                && (!valid_key(key) || h.engine.note_key_known(account, key))
            {
                h.scope
                    .direct(client, &Session::failure(req.to_owned(), "rejected"));
                return true;
            }
            return false;
        }
    }
    true
}

pub(super) fn sign_input(
    h: &mut Host,
    input: lava89_core::engine::protocol::Input,
    stamp: sign_trace::Stamp,
    key: Option<&str>,
) {
    use lava89_core::engine::protocol::Input;
    let req = if let (Some(key), Input::Action { req, .. }) = (key, &input) {
        Some((key, req.clone()))
    } else {
        None
    };
    h.sign_input(input, stamp);
    if let Some((key, req)) = req {
        h.engine.bind_note_key(&req, key.to_owned());
    }
}

pub(super) fn persist(host: &Rc<RefCell<Host>>) {
    admission::release(host);
    ownership::pump(host);
    let work = {
        let mut h = host.borrow_mut();
        if h.stopped || !h.loaded || h.note_outbox.busy || now() < h.note_outbox.next {
            return;
        }
        let outbox = &h.engine.network.note_outbox;
        let Some(checkpoint) = outbox.snapshot() else {
            return;
        };
        let (Some(db), Some(expected), Ok(controller), Ok(records)) = (
            h.db.clone(),
            h.note_outbox.authority.clone(),
            web_sys::AbortController::new(),
            outbox.acceptance_records(&h.engine.store),
        ) else {
            h.engine.fail_note_checkpoint(checkpoint.revision);
            h.note_outbox.next = now() + 1_500;
            h.wake();
            return;
        };
        let cache = (!records.is_empty()).then(|| {
            Box::new(idb_accounts::NoteCache {
                access: h.engine.durable_write_observation(h.time(), &records),
                records,
            })
        });
        h.note_outbox.busy = true;
        (db, expected, checkpoint, controller, cache)
    };
    let weak = Rc::downgrade(host);
    wasm_bindgen_futures::spawn_local(async move {
        let (db, expected, checkpoint, controller, cache) = work;
        let result = idb_accounts::run(
            &db,
            Change::NoteOutbox {
                expected: expected.clone(),
                rows: checkpoint.rows,
                cache,
            },
            &controller.signal(),
        )
        .await;
        let Some(host) = weak.upgrade() else { return };
        let mut h = host.borrow_mut();
        if h.stopped {
            return;
        }
        h.note_outbox.busy = false;
        // The first frame waits for this commit: run the next turn now, not at the quiet deadline.
        h.wake();
        if let Ok(idb_accounts::Reply::NoteOutbox(authority, settled, redirects)) = result {
            if h.note_outbox.authority.as_ref() == Some(&expected) {
                h.note_outbox.authority = Some(authority);
            }
            for (id, current) in redirects {
                h.engine.follow_note_checkpoint(&id, &current);
            }
            let at = h.time();
            h.engine
                .network
                .commit_note_checkpoint(checkpoint.revision, at);
            // Announce the committed identity before a concurrent settlement
            // finishes the original request for that same event.
            for status in settled {
                h.engine.reconcile_signed_note(status);
            }
        } else {
            h.engine.fail_note_checkpoint(checkpoint.revision);
            h.note_outbox.next = now() + 1_500;
            if matches!(result, Err(Failure::Conflict))
                && h.note_outbox.authority.as_ref() == Some(&expected)
                && let Some(restart) = h.note_outbox.restart.take()
            {
                // Finish the failed action before reconnecting. The new host must
                // load the account snapshot and outbox together before Retry.
                for output in h.engine.drain() {
                    if matches!(output, Output::Error { .. } | Output::Result { .. }) {
                        h.sign_trace.output(&output);
                        post(&h, &output);
                    }
                }
                for id in h.sessions.keys() {
                    h.scope
                        .direct(*id, &lava89_core::engine::wire::Output::Reconnect);
                }
                drop(h);
                let _ = restart.call0(&JsValue::UNDEFINED);
            }
        }
    });
}
