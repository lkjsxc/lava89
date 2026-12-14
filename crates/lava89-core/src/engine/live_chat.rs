//! One stream: its activity (`focus`), its kind 1311 chat over the store's room index
//! (store/live_rooms.rs) and the write gate for new messages. Activity policy is in live.rs.
use super::{
    live::{CHAT, Listed, list, shown, stream},
    protocol::{Query, Source},
    settings::PrivateLists,
};
use crate::store::{Event, Store};
use lava89_nips::address::Coordinate;
use std::collections::HashSet;

pub(super) fn focus_with(
    store: &Store,
    q: &Query,
    private: &PrivateLists,
    muted: &HashSet<String>,
) -> Option<Listed> {
    let event = store.addressed(&stream(q)?)?;
    let listed = list(store, store.clock_seconds(), event, muted)?;
    shown(store, q, private, muted, &listed).then_some(listed)
}
/// The stream a `stream` query names, when its newest revision is retained and shown.
pub fn focus(store: &Store, q: &Query, private: &PrivateLists) -> Option<Listed> {
    focus_with(
        store,
        q,
        private,
        &super::zap_flow::muted_people(store, q, private),
    )
}

/// Chat lines dated further ahead than this are not taken as a sign of life.
const SKEW: u64 = 60;

/// Newest message in a room that counts as a sign of life: not from a muted person and not
/// dated ahead of the clock. Bound: looks at most CHAT messages of the room.
pub(super) fn chat_at(store: &Store, room: &str, muted: &HashSet<String>, now: u64) -> Option<u64> {
    store
        .room_chat(room)
        .take(CHAT)
        .find(|l| l.order.0 <= now.saturating_add(SKEW) && !muted.contains(&l.pubkey_hex()))
        .map(|l| l.order.0)
}
/// A room's chat, newest first: the room's own index, then `until`, mutes and visibility, and
/// only then the CHAT cap, so other rooms and hidden lines never take a shown line's place.
fn chat(
    store: &Store,
    q: &Query,
    private: &PrivateLists,
    muted: &HashSet<String>,
    room: &str,
) -> Vec<Event> {
    let until = q.filters.until.unwrap_or(u64::MAX);
    store
        .room_chat(room)
        .filter(|l| l.order.0 <= until && !muted.contains(&l.pubkey_hex()))
        .map(|l| l.materialize())
        .filter(|e| super::visibility::reason(store, q, e, private).is_none())
        .take(CHAT)
        .collect()
}

/// The stream's chat, newest first, without muted or deleted messages. A stream is one thing:
/// with no shown activity (unknown, deleted, expired or hidden by a mute) it has no chat either.
pub fn messages(store: &Store, q: &Query, private: &PrivateLists) -> Vec<Event> {
    let muted = super::zap_flow::muted_people(store, q, private);
    match focus_with(store, q, private, &muted) {
        Some(l) if q.source == Source::Stream => chat(store, q, private, &muted, &l.address()),
        _ => vec![],
    }
}

/// Whether `account` may send chat to `coordinate` now: the activity is retained and shown to
/// that account. Checked when the draft is built and again when the signed message returns.
pub(super) fn chat_open(
    store: &Store,
    private: &PrivateLists,
    coordinate: &Coordinate,
    account: &str,
) -> bool {
    let q = Query {
        source: Source::Stream,
        target: Some(coordinate.to_string()),
        account: Some(account.to_owned()),
        ..Default::default()
    };
    focus(store, &q, private).is_some()
}

/// The tags of a chat draft for `raw` (a stream coordinate) from `account`: refused unless the
/// stream is open to it, with the activity as root and the first relay it was seen on as hint.
pub(super) fn draft_tags(
    engine: &super::Engine,
    raw: &str,
    account: &str,
    solo: bool,
) -> Result<Vec<Vec<String>>, &'static str> {
    // Stream chat is neither a channel message nor a reply.
    if !solo {
        return Err("rejected");
    }
    let c = super::live::coordinate(Some(raw)).ok_or("rejected")?;
    if !chat_open(&engine.store, &engine.private_lists, &c, account) {
        return Err("not-found");
    }
    let relay = engine
        .store
        .addressed(&c)
        .and_then(|e| engine.store.seen_on(&e.id).into_iter().next());
    Ok(lava89_nips::live::chat_tags(
        &c.to_string(),
        relay.as_deref(),
    ))
}
