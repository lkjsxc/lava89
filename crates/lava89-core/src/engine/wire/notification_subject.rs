//! One authorization/mute decision feeds rows, badges and read-watermark ties.
use crate::engine::{Engine, protocol::Query, query, zaps::Sender};
use lava89_protocol::NostrEvent;
use std::borrow::Cow;
pub(super) fn subject<'a>(
    engine: &Engine,
    q: &Query,
    raw: &'a NostrEvent,
    account: &str,
) -> Option<Cow<'a, NostrEvent>> {
    if crate::engine::acts::is_act(raw.kind)
        && crate::engine::acts::target(raw)
            .and_then(|id| engine.store.get(&id))
            .is_some_and(|target| {
                crate::engine::acts::is_act(target.kind) && target.pubkey != account
            })
    {
        return None;
    }
    let event = if raw.kind == 9735 {
        let trusted = engine.zaps.receipts.get(&engine.store, &raw.id)?;
        let description = lava89_nips::event::unique(&raw.tags, "description").ok()??;
        let request = lava89_protocol::parse_nostr_event_json(description, None).ok()?;
        if !matches!(trusted.payer, Sender::Public { .. }) && request.pubkey == account {
            return None;
        }
        Cow::Owned(request)
    } else {
        Cow::Borrowed(raw)
    };
    if event.pubkey == account
        || query::hidden_with_lists(&engine.store, q, &event, &engine.private_lists).is_some()
    {
        return None;
    }
    Some(event)
}

/// The p-tag index proves recipient, kind and date. Plain notes without
/// e tags cannot be replies. All other predicates and every public, private
/// or pending mute require the ordinary decoded path.
pub(super) fn plain_reader(
    engine: &Engine,
    q: &Query,
    account: &str,
) -> Option<crate::store::compact::Id> {
    let dates = crate::engine::protocol::Filters {
        since: q.filters.since,
        until: q.filters.until,
        ..Default::default()
    };
    if q.filters != dates || !crate::kinds::policy(1).openable {
        return None;
    }
    let (public, private) = engine
        .store
        .reader_mute_tags(account, &engine.private_lists);
    if !public.is_empty() || !private.is_empty() {
        return None;
    }
    crate::store::compact::decode_id(account)
}
