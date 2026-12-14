//! A browser enqueue grants no signing authority. A draft lock spans the
//! durable recheck, signature and first checkpoint, even across asset graphs.
use super::*;
use crate::browser::idb_authority::{Guard, try_note_owner};

#[derive(Default)]
pub(super) struct Admissions {
    // At most 64 in total. Never take another Worker's live signing lease.
    waiting: Vec<(String, String)>,
    guards: BTreeMap<(String, String), Guard>,
}

pub(super) fn waiting(h: &Host, account: &str, key: &str) -> bool {
    h.note_outbox
        .admissions
        .waiting
        .iter()
        .any(|(a, k)| a == account && k == key)
}

pub(super) fn release(host: &Rc<RefCell<Host>>) {
    let mut h = host.borrow_mut();
    let h = &mut *h;
    h.note_outbox
        .admissions
        .guards
        .retain(|(account, key), _| h.engine.note_key_in_flight(account, key));
}

async fn acquire(name: &str) -> Result<Guard, String> {
    for _ in 0..60 {
        if let Some(guard) = try_note_owner(name).await? {
            return Ok(guard);
        }
        crate::browser::promise::pause(250)
            .await
            .map_err(|_| "admission timer")?;
    }
    Err("draft authority busy".into())
}

pub(in crate::worker) fn admit(h: &mut Host, client: u64, input: W, stamp: sign_trace::Stamp) {
    let Some((req, account, key)) = publish(&input) else {
        return;
    };
    let queue = &mut h.note_outbox.admissions;
    if !valid_key(key)
        || !lava89_protocol::is_pubkey(account)
        || queue.waiting.len() + queue.guards.len() >= 64
    {
        h.scope
            .direct(client, &Session::failure(req.to_owned(), "rejected"));
        return;
    }
    let Some(db) = h.db.clone() else {
        h.scope
            .direct(client, &Session::failure(req.to_owned(), "internal"));
        return;
    };
    let weak = h.schedule.host.clone();
    let (req, account, key) = (req.to_owned(), account.to_owned(), key.to_owned());
    queue.waiting.push((account.clone(), key.clone()));
    wasm_bindgen_futures::spawn_local(async move {
        let acquired = async {
            let guard = acquire(&format!("draft:{account}:{key}")).await?;
            let raw = idb::kv_get(&db, &storage_key(&account)).await?;
            Ok::<_, String>((guard, raw))
        }
        .await;
        let Some(host) = weak.upgrade() else {
            return;
        };
        let mut h = host.borrow_mut();
        let waiting = &mut h.note_outbox.admissions.waiting;
        if let Some(at) = waiting.iter().position(|(a, k)| a == &account && k == &key) {
            waiting.swap_remove(at);
        }
        if h.stopped || !h.loaded || !h.sessions.contains_key(&client) {
            return;
        }
        // The account can disappear while a different Worker owns the draft.
        if !h.accounts.entries.iter().any(|a| a.pubkey == account) {
            h.scope.direct(client, &Session::failure(req, "signed-out"));
            return;
        }
        let Ok((guard, raw)) = acquired else {
            h.scope.direct(client, &Session::failure(req, "internal"));
            return;
        };
        let Ok(id) = h
            .engine
            .network
            .note_outbox
            .admission(&account, &key, raw.as_deref())
        else {
            h.scope.direct(client, &Session::failure(req, "internal"));
            return;
        };
        h.scope.direct(
            client,
            &Session::note_admitted(&req, &account, &key, id.as_deref()),
        );
        if id.is_some() {
            h.scope.direct(
                client,
                &Session::note_outbox(&account, vec![key], &h.engine.network.note_outbox),
            );
        } else {
            h.note_outbox
                .admissions
                .guards
                .insert((account, key), guard);
            h.admitted(client, input, stamp);
        }
        h.wake();
    });
}
