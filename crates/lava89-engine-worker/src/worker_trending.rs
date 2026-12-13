//! Direct, session-owned output. No planner inputs or new event subscriptions.
use super::*;
use lava89_core::engine::{trending::Start, wire::Output as W};

fn account(h: &Host) -> Option<String> {
    let active = h.accounts.active.as_ref()?;
    if !h.loaded
        || h.stopped
        || account_failure::failed(h)
        || !h.accounts.entries.iter().any(|a| &a.pubkey == active)
    {
        return None;
    }
    // A verified account list wins. Device defaults and another port's
    // bootstrap cannot supply an absent account relay scope.
    let owner = h
        .relay_owner
        .as_ref()
        .map(|pair| &pair.0)
        .or(h.explicit_relay_owner.as_ref());
    (owner == Some(active)).then(|| active.clone())
}

pub(super) fn send(h: &Host, replies: Vec<(u64, W)>) {
    for (id, reply) in replies {
        if h.sessions.contains_key(&id) {
            h.scope.direct(id, &reply);
        }
    }
}

pub(super) fn start(h: &mut Host, id: u64, start: Start) {
    if !h.sessions.contains_key(&id) {
        return;
    }
    let user = account(h).filter(|_| !h.account_busy && h.account_tasks.is_empty());
    let now = h.time();
    let replies = h.trending.start(&h.engine, user.as_deref(), id, start, now);
    send(h, replies);
    if h.trending.wake_at(now).is_some() {
        h.schedule.arm(4);
    }
}

pub(super) fn validate(h: &mut Host) {
    if !h.trending.active() {
        return;
    }
    let user = account(h);
    let replies = h.trending.validate(&h.engine, user.as_deref(), h.time());
    send(h, replies);
}
pub(super) fn revoke(h: &mut Host) {
    let replies = h.trending.revoke();
    send(h, replies);
}
pub(super) fn run(h: &mut Host) {
    if !h.trending.active() {
        return;
    }
    let offset = h.clock_offset;
    let user = account(h);
    let replies = h
        .trending
        .pump(&h.engine, user.as_deref(), || now().saturating_add(offset));
    send(h, replies);
}
