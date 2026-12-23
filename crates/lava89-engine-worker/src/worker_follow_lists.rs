//! Keeps the known follow list sizes on the device, written as soon as they change:
//! a notice closed just before the page closes must not come back.
use super::*;
use lava89_core::engine::{follow_drop::KEY, wire::Session};

#[derive(Default)]
pub(super) struct State {
    saved: u64,
    busy: bool,
}

pub(super) fn told(h: &mut Host, client: u64, req: String, account: &str) {
    h.engine.follow_lists.told(account);
    h.account_revision = u64::MAX;
    h.scope.direct(client, &Session::accepted(req));
    h.wake();
}

/// Before the account summary is drawn, so it carries what this look found.
pub(super) fn watch(h: &mut Host) {
    let at = h.time();
    let Host {
        engine, accounts, ..
    } = h;
    engine.watch_follow_lists(accounts.entries.iter().map(|a| a.pubkey.as_str()), at);
}

pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let (db, revision, raw) = {
        let mut h = host.borrow_mut();
        let Some(db) = h.db.clone() else { return };
        let revision = h.engine.follow_lists.revision;
        if h.follow_lists.busy || h.follow_lists.saved == revision {
            return;
        }
        h.follow_lists.busy = true;
        (db, revision, h.engine.follow_lists.json())
    };
    let weak = Rc::downgrade(host);
    wasm_bindgen_futures::spawn_local(async move {
        // A failed write waits for the next change: the notice still shows meanwhile.
        let _ = idb::kv_put(&db, KEY, &raw).await;
        let Some(host) = weak.upgrade() else { return };
        let mut h = host.borrow_mut();
        h.follow_lists.busy = false;
        h.follow_lists.saved = revision;
    });
}
