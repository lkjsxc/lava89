//! Failed boot is a capability handshake followed by explicit request failures.
use super::*;
use lava89_core::engine::{
    account_storage,
    wire::{Input as I, Output as O, Session},
    zaps,
};
pub(super) fn failed(h: &Host) -> bool {
    matches!(h.account_store.state, account_storage::State::Unavailable)
}
pub(super) fn ready(h: &Host, id: u64, shared: bool) {
    // Drain the transport's pre-ready queue without claiming an empty account load.
    h.scope
        .direct(id, &Session::ready_account_unavailable(shared));
}
pub(super) fn fail(h: &mut Host) {
    if h.stopped {
        return;
    }
    h.account_store.opening = None;
    h.account_store.state = account_storage::State::Unavailable;
    check::reconcile(h, None);
    h.storage.database_failed = true;
    for id in h.sessions.keys().copied() {
        ready(h, id, matches!(h.scope, Sink::Shared { .. }));
    }
    for (id, message, _) in std::mem::take(&mut h.startup) {
        input(h, id, message);
    }
}
pub(super) fn input(h: &mut Host, id: u64, message: I) {
    let out = match message {
        I::FollowCareStart(_) | I::FollowCareCancel(_) => {
            follow_care::input(h, id, message);
            None
        }
        I::WalletWatch { req, account } => Some(O::WalletState {
            req,
            state: serde_json::json!({"account":account,"phase":"failed","setup":"unknown","discovery":"partial",
                "error":"internal","mints":[],"activity":[],"nutzapInfo":{"phase":"missing","mints":[],"relays":[]},"operations":[]}),
        }),
        I::Act { req, .. }
        | I::ActionWindow(
            lava89_core::engine::action_window::wire::Command::Stage { req, .. }
            | lava89_core::engine::action_window::wire::Command::Retry { req, .. },
        ) => Some(Session::failure(req, "internal")),
        I::Open { sub, .. } => Some(O::State {
            sub,
            state: serde_json::json!({
                "phase":"failed", "relaysAsked":0, "relaysAnswered":0, "error":"internal"
            }),
        }),
        I::DmOpen { sub, query, .. } => Some(O::Dm {
            sub,
            snapshot: lava89_core::engine::dm::Inbox::default().snapshot(
                &query,
                "failed",
                Some("internal".into()),
                false,
            ),
        }),
        I::ZapQuote { req, query } => Some(O::ZapQuote {
            req,
            quote: zaps::Quote {
                target: query.target,
                phase: zaps::Phase::Failed,
                error: Some(zaps::Failure::Rejected),
                recipients: vec![],
            },
        }),
        I::ZapReceipts { req, query } => Some(O::ZapReceipts {
            req,
            page: zaps::ReceiptView {
                target: query.target,
                phase: zaps::Phase::Failed,
                error: Some(zaps::Failure::Rejected),
                coverage: zaps::Coverage::Failed,
                page: None,
            },
        }),
        I::Stats { req } => Some(O::Stats {
            req,
            stats: h.engine.stats(),
        }),
        I::RowAtTime { req, sub, .. } => Some(O::RowAtTime {
            req,
            sub,
            key: None,
            at: None,
            cached: false,
        }),
        I::Heartbeat { wake, probe } => {
            if wake && !h.stopped && failed(h) && std::mem::take(&mut h.account_store.retry_open) {
                // Only an interrupted open can arm this retry. One bounded boot
                // sequence at a time, without replaying already failed requests.
                h.account_store.state = account_storage::State::Loading;
                h.storage.database_failed = false;
                let weak = h.schedule.host.clone();
                wasm_bindgen_futures::spawn_local(async move {
                    if let Some(host) = weak.upgrade()
                        && !host.borrow().stopped
                    {
                        account_boot::load(&host);
                    }
                });
            } else if wake && h.loaded && !failed(h) {
                let at = h.time();
                h.engine.network.wake_relays(at);
                h.wake();
            }
            if let Sink::Shared { clients, .. } = &mut h.scope {
                clients.heartbeat(id, now());
            }
            Some(O::heartbeat(probe))
        }
        I::Detach => {
            shared::detach(h, id);
            None
        }
        _ => None,
    };
    if let Some(out) = out {
        h.scope.direct(id, &out);
    }
}
