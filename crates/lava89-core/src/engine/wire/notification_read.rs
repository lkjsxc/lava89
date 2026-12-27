//! Seen snapshots trust and exceptions in the same account persistence transaction.
use crate::engine::{
    Engine, query,
    zaps::{ReadSnapshot, ReadState},
};
use std::collections::BTreeSet;
#[derive(Default)]
pub struct NotificationMark {
    pub at: u64,
    pub ties: BTreeSet<String>,
    pub zaps: ReadState,
}
pub fn notification_read_mark(engine: &Engine, account: &str) -> NotificationMark {
    let (at, ties) = notification_watermark(engine, account);
    let query = crate::engine::protocol::Query {
        source: crate::engine::protocol::Source::Notifications,
        account: Some(account.into()),
        ..Default::default()
    };
    let events = query::events(&engine.store, &query);
    let mut state = engine
        .notification_zaps
        .get(account)
        .cloned()
        .unwrap_or_default();
    state.normalize();
    let mut snapshot = ReadSnapshot::default();
    for id in state.deferred().chain(
        events
            .iter()
            .filter(|e| e.kind == 9735)
            .map(|e| e.id.as_str()),
    ) {
        if let Some(payment) = engine.zaps.receipts.logical_id(&engine.store, id) {
            snapshot.payments.insert(id.into(), payment);
        }
        if engine.zaps.receipts.rejected(id) {
            snapshot.invalid.insert(id.into());
        }
    }
    let reader = super::notification_subject::Reader::new(engine, account);
    for event in events.iter().filter(|event| event.kind == 9735) {
        let evidence = engine.zaps.receipts.evidence(
            &engine.store,
            &engine.zaps.providers,
            [event.id.as_str()],
            engine.network.now / 1000,
        );
        if evidence.unverified > 0 {
            snapshot.pending.insert(event.id.clone());
        }
        if reader.subject(event).is_some()
            && let Some(payment) = snapshot.payments.get(&event.id)
        {
            snapshot.acknowledged.insert(payment.clone());
        }
    }
    state.acknowledge(snapshot);
    NotificationMark {
        at,
        ties,
        zaps: state,
    }
}
pub(super) fn aliases(engine: &Engine, account: &str) -> BTreeSet<String> {
    engine
        .notification_zaps
        .get(account)
        .into_iter()
        .flat_map(|state| state.deferred())
        .filter_map(|id| engine.zaps.receipts.logical_id(&engine.store, id))
        .collect()
}
pub(super) fn unread(
    engine: &Engine,
    account: &str,
    event: &lava89_protocol::NostrEvent,
    aliases: &BTreeSet<String>,
    ordinary: bool,
) -> bool {
    if event.kind != 9735 {
        return ordinary;
    }
    // A receipt nobody vouches for is shown, but never raises a mark.
    let Some(payment) = engine.zaps.receipts.logical_id(&engine.store, &event.id) else {
        return false;
    };
    let Some(state) = engine.notification_zaps.get(account) else {
        return ordinary;
    };
    state.is_unread(&event.id, &payment, aliases, ordinary)
}

/// Newer than the read mark, or beside it and not among the events read with it.
pub(super) fn after_mark(
    engine: &Engine,
    account: &str,
    event: &lava89_protocol::NostrEvent,
) -> bool {
    after_mark_at(
        engine,
        account,
        event.created_at.saturating_mul(1000),
        &event.id,
    )
}

pub(super) fn after_mark_at(engine: &Engine, account: &str, at: u64, id: &str) -> bool {
    let seen = engine.seen.get(account).copied().unwrap_or(0);
    at >= seen
        && engine
            .notification_ties
            .get(account)
            .map_or(at > seen, |ids| !ids.contains(id))
}

/// The clock bounds a new mark: an event dated ahead of it is remembered by ID, as are
/// timestamp ties, so what arrives before its date (or in the same second) remains unread.
pub fn notification_watermark(
    engine: &crate::engine::Engine,
    account: &str,
) -> (u64, std::collections::BTreeSet<String>) {
    let query = crate::engine::protocol::Query {
        source: crate::engine::protocol::Source::Notifications,
        account: Some(account.into()),
        ..Default::default()
    };
    let reader = super::notification_subject::Reader::new(engine, account);
    let events = crate::engine::query::events(&engine.store, &query)
        .into_iter()
        .filter(|event| reader.subject(event).is_some())
        .collect::<Vec<_>>();
    let now = engine.network.now;
    let at = events
        .iter()
        .map(|e| e.created_at.saturating_mul(1000))
        .filter(|at| *at <= now)
        .max()
        .unwrap_or(0)
        .max(engine.seen.get(account).copied().unwrap_or(0));
    (
        at,
        events
            .iter()
            .filter(|e| e.created_at.saturating_mul(1000) >= at)
            .take(crate::engine::accounts::TIE_IDS)
            .map(|e| e.id.clone())
            .collect(),
    )
}
