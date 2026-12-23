//! Keeps the known follow list sizes on the device. A change is saved, and compared with what another
//! Worker saved, before a notice shows; one closed just before the page closes must not come back.
use super::*;
use lava89_core::engine::{
    follow_drop::{Drop, KEY},
    wire::Session,
};

const RETRY_MS: u64 = 5_000;

#[derive(Default)]
pub(super) struct State {
    saved: u64,
    compared: u64,
    next: u64,
    busy: bool,
    /// The record could not be read at start: judging or saving without it would erase it.
    unread: bool,
}

pub(super) fn restore(h: &mut Host, raw: Result<Option<String>, String>) {
    match raw {
        Ok(Some(raw)) => h.engine.follow_lists.restore(&raw),
        Ok(None) => {}
        Err(_) => h.follow_lists.unread = true,
    }
}

pub(super) fn told(h: &mut Host, client: u64, req: String, account: &str) {
    h.engine.follow_lists.told(account);
    h.account_revision = u64::MAX;
    h.scope.direct(client, &Session::accepted(req));
    h.wake();
}

/// Before the account summary is drawn, so it carries what this look found.
pub(super) fn watch(h: &mut Host) {
    if h.follow_lists.unread {
        return;
    }
    // The Worker's own clock can stop while the computer sleeps.
    let at = h.time().max(js_sys::Date::now() as u64);
    let Host {
        engine, accounts, ..
    } = h;
    engine.watch_follow_lists(accounts.entries.iter().map(|a| a.pubkey.as_str()), at);
}

/// A drop once it has been compared with the saved record.
pub(super) fn drop_of(h: &Host, account: &str) -> Option<Drop> {
    let lists = &h.engine.follow_lists;
    lists
        .drop_of(account)
        .filter(|_| h.follow_lists.compared == lists.revision)
}

pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let (db, revision) = {
        let mut h = host.borrow_mut();
        let Some(db) = h.db.clone() else { return };
        let (at, revision) = (h.time(), h.engine.follow_lists.revision);
        let state = &mut h.follow_lists;
        if state.busy || state.unread || state.saved == revision || at < state.next {
            return;
        }
        state.busy = true;
        (db, revision)
    };
    let weak = Rc::downgrade(host);
    wasm_bindgen_futures::spawn_local(async move {
        let theirs = idb::kv_get(&db, KEY).await;
        let raw = {
            let Some(host) = weak.upgrade() else { return };
            let mut h = host.borrow_mut();
            let theirs = theirs.as_ref().ok().and_then(|raw| raw.as_deref());
            h.engine.follow_lists.merged(theirs)
        };
        let result = idb::kv_put(&db, KEY, &raw).await;
        let Some(host) = weak.upgrade() else { return };
        let mut h = host.borrow_mut();
        h.follow_lists.busy = false;
        h.follow_lists.compared = revision;
        if theirs.is_ok() && result.is_ok() {
            h.follow_lists.saved = revision;
        } else {
            h.follow_lists.next = h.time() + RETRY_MS;
        }
        h.account_revision = u64::MAX;
        h.wake();
    });
}
