//! One bounded aggregate per Worker. No per-message IDB writes.
use super::*;
use lava89_core::engine::{
    traffic::{KEY, Traffic},
    wire::Session,
};

const FLUSH_MS: u64 = 5_000;
pub(super) struct State {
    pub data: Traffic,
    revision: u64,
    saved: u64,
    next: u64,
    busy: bool,
    reset: Option<(u64, String, u64)>,
}
impl State {
    pub fn new(at: u64) -> Self {
        Self {
            data: Traffic::new(at),
            revision: 1,
            saved: 0,
            next: 0,
            busy: false,
            reset: None,
        }
    }
    pub fn record(&mut self, url: &str, text: &str, sent: bool) {
        self.data.record(url, text, sent);
        self.revision = self.revision.saturating_add(1);
    }
    pub fn restore(&mut self, raw: Option<&str>, at: u64) {
        self.data = Traffic::restore(raw, at);
    }
}
pub(super) fn reset(h: &mut Host, client: u64, req: String) {
    if h.traffic.reset.is_some() {
        h.scope.direct(client, &Session::failure(req, "rejected"));
        return;
    }
    h.traffic.data = Traffic::new(h.time());
    h.traffic.revision = h.traffic.revision.saturating_add(1);
    h.traffic.reset = Some((client, req, h.traffic.revision));
    h.traffic.next = 0;
    h.wake();
}
pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let (db, revision, raw) = {
        let mut h = host.borrow_mut();
        let Some(db) = h.db.clone() else { return };
        let at = h.time();
        let state = &mut h.traffic;
        if state.busy || state.saved == state.revision || at < state.next {
            return;
        }
        let Ok(raw) = serde_json::to_string(&state.data) else {
            return;
        };
        state.busy = true;
        state.next = at + FLUSH_MS;
        (db, state.revision, raw)
    };
    let weak = Rc::downgrade(host);
    wasm_bindgen_futures::spawn_local(async move {
        let result = idb::kv_put(&db, KEY, &raw).await;
        let Some(host) = weak.upgrade() else { return };
        let mut h = host.borrow_mut();
        if h.stopped {
            return;
        }
        h.traffic.busy = false;
        if result.is_ok() {
            h.traffic.saved = revision;
        }
        if h.traffic
            .reset
            .as_ref()
            .is_some_and(|(_, _, rev)| *rev <= revision)
        {
            let (client, req, _) = h.traffic.reset.take().unwrap();
            let output = if result.is_ok() {
                Session::accepted(req)
            } else {
                Session::failure(req, "storage-write-failed")
            };
            h.scope.direct(client, &output);
        } else if h.traffic.reset.is_some() {
            h.traffic.next = 0;
        }
    });
}
pub(super) fn input(h: &mut Host, client: u64, input: &lava89_core::engine::wire::Input) -> bool {
    use lava89_core::engine::wire::{Input, Output, actions::Action};
    match input {
        Input::Stats { req } => {
            let mut stats = h.sign_trace.stats(&h.engine);
            stats["traffic"] = h.traffic.data.view();
            h.scope.direct(
                client,
                &Output::Stats {
                    req: req.clone(),
                    stats,
                },
            );
        }
        Input::Act {
            req,
            action: Action::TrafficReset,
        } => reset(h, client, req.clone()),
        _ => return false,
    }
    true
}
