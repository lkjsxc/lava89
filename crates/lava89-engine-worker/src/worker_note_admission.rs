//! A browser enqueue grants no signing authority. A draft lock spans the
//! durable recheck, signature and first checkpoint, even across asset graphs.
use super::*;
use crate::browser::idb_authority::{Guard, try_note_owner};

use crate::browser::timer::Timer;
use lava89_core::engine::wire::note_commands::Authorization;

struct Waiting {
    client: u64,
    req: String,
    account: String,
    key: String,
    prepared: Option<(Guard, W, sign_trace::Stamp)>,
    _live: Rc<()>,
    _expiry: Timer,
}
#[derive(Default)]
pub(super) struct Admissions {
    // At most 64 live slots including held leases. Tokens never repeat on a Host.
    next: u64,
    // Cancelled work still counts until its current browser promise completes.
    tasks: Rc<()>,
    waiting: BTreeMap<u64, Waiting>,
    guards: BTreeMap<(String, String), Guard>,
}
impl Admissions {
    pub(super) fn reset(&mut self) {
        self.waiting.clear();
        self.guards.clear();
    }
}

pub(super) fn waiting(h: &Host, account: &str, key: &str) -> bool {
    h.note_outbox
        .admissions
        .waiting
        .values()
        .any(|w| w.account == account && w.key == key)
}
pub(in crate::worker) fn detach(h: &mut Host, client: u64) {
    h.note_outbox
        .admissions
        .waiting
        .retain(|_, w| w.client != client);
}
pub(in crate::worker) fn cancel(h: &mut Host, client: u64, req: &str) {
    h.note_outbox
        .admissions
        .waiting
        .retain(|_, w| w.client != client || w.req != req);
}
pub(super) fn discard(h: &mut Host, account: &str, key: &str) {
    h.note_outbox
        .admissions
        .waiting
        .retain(|_, w| w.account != account || w.key != key);
}

pub(in crate::worker) fn authorize(h: &mut Host, client: u64, grant: Authorization) {
    let queue = &mut h.note_outbox.admissions;
    if !queue
        .waiting
        .get(&grant.token)
        .is_some_and(|w| w.client == client && w.req == grant.req && w.prepared.is_some())
    {
        return;
    }
    let Some(mut w) = queue.waiting.remove(&grant.token) else {
        return;
    };
    let Some((guard, input, stamp)) = w.prepared.take() else {
        return;
    };
    if h.stopped || !h.loaded || !h.sessions.contains_key(&client) {
        return;
    }
    if !h.accounts.entries.iter().any(|a| a.pubkey == w.account)
        || js_sys::Date::now() as u64 >= grant.deadline
    {
        h.scope.direct(client, &Session::failure(w.req, "rejected"));
        return;
    }
    queue.guards.insert((w.account, w.key), guard);
    h.admitted(client, input, stamp);
    h.wake();
}

pub(super) fn release(host: &Rc<RefCell<Host>>) {
    let mut h = host.borrow_mut();
    let h = &mut *h;
    h.note_outbox
        .admissions
        .guards
        .retain(|(account, key), _| h.engine.note_key_in_flight(account, key));
}

async fn acquire(name: &str, live: &std::rc::Weak<()>) -> Result<Guard, String> {
    for _ in 0..60 {
        if live.strong_count() == 0 {
            return Err("cancelled".into());
        }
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
        || Rc::strong_count(&queue.tasks) > 64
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
    queue.next += 1;
    let token = queue.next;
    let watcher = weak.clone();
    let Ok(timer) = Timer::after(60_000, move || {
        if let Some(host) = watcher.upgrade() {
            let mut h = host.borrow_mut();
            if let Some(w) = h.note_outbox.admissions.waiting.remove(&token) {
                h.scope
                    .direct(w.client, &Session::failure(w.req, "internal"));
            }
        }
    }) else {
        h.scope.direct(client, &Session::failure(req, "internal"));
        return;
    };
    let tasks = queue.tasks.clone();
    let live = Rc::new(());
    let alive = Rc::downgrade(&live);
    queue.waiting.insert(
        token,
        Waiting {
            client,
            req: req.clone(),
            account: account.clone(),
            key: key.clone(),
            prepared: None,
            _live: live,
            _expiry: timer,
        },
    );
    wasm_bindgen_futures::spawn_local(async move {
        let acquired = async {
            let guard = acquire(&format!("draft:{account}:{key}"), &alive).await?;
            let raw = idb::kv_get(&db, &storage_key(&account)).await?;
            Ok::<_, String>((guard, raw))
        }
        .await;
        drop(tasks);
        let Some(host) = weak.upgrade() else {
            return;
        };
        let mut h = host.borrow_mut();
        let Some(mut waiting) = h.note_outbox.admissions.waiting.remove(&token) else {
            return;
        };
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
        let Ok(id) = h.engine.admit_note_draft(&account, &key, raw.as_deref()) else {
            h.scope.direct(client, &Session::failure(req, "internal"));
            return;
        };
        h.scope.direct(
            client,
            &Session::note_admitted(&req, &account, &key, id.as_deref(), token),
        );
        if id.is_some() {
            h.scope.direct(
                client,
                &Session::note_outbox(&account, vec![key], &h.engine.network.note_outbox),
            );
        } else {
            // Reacquiring the lock does not grant permission to sign. The
            // originating live page must still own the unexpired intent.
            waiting.prepared = Some((guard, input, stamp));
            h.note_outbox.admissions.waiting.insert(token, waiting);
        }
        h.wake();
    });
}
