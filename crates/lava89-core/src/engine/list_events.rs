//! Finite bookmark membership follows the decrypted/public tag set in tag order.
//! Temporary membership is bounded by the retained list payload and event store.
use super::{
    protocol::{Query, Source},
    settings::PrivateLists,
};
use crate::store::{Event, Store};
use std::collections::BTreeSet;
pub(super) fn events(store: &Store, q: &Query, private: &PrivateLists) -> Vec<Event> {
    if q.source == Source::Pins {
        return super::pins::events(store, q);
    }
    if q.source != Source::Bookmarks {
        // Private mutes decide which collapsed repost places a row, as in Order.
        return super::query::events_for(store, q, private);
    }
    let Some(list) = q
        .account
        .as_deref()
        .and_then(|a| store.replaceable(a, 10003))
    else {
        return vec![];
    };
    let mut seen = BTreeSet::new();
    let ids = |tag: &Vec<String>| {
        tag.first()
            .is_some_and(|key| key == "e")
            .then(|| tag.get(1))
            .flatten()
            .cloned()
    };
    list.tags
        .iter()
        .filter_map(ids)
        .filter(|id| store.reader_tag_visible(&list.pubkey, 10003, &["e", id]))
        .chain(private.get(&list.id).into_iter().flatten().filter_map(ids))
        .filter(|id| lava89_protocol::is_event_id(id) && seen.insert(id.clone()))
        .filter_map(|id| store.get(&id))
        .filter(|event| super::query::matches_note(store, q, event))
        .collect()
}

/// Both profile demand and wire rows use the same membership in the same order.
pub(super) fn people(store: &Store, q: &Query, private: &PrivateLists) -> Vec<String> {
    let Some(event) = events(store, q, private).into_iter().next() else {
        return vec![];
    };
    if event.kind == super::follow_packs::KIND {
        return super::follow_packs::members(&event).0;
    }
    let mut seen = BTreeSet::new();
    super::settings::list_tags_for(&event, private, q.account.as_deref())
        .into_iter()
        .filter(|t| t.first().is_some_and(|k| k == "p"))
        .filter_map(|t| t.get(1).cloned())
        .filter(|p| lava89_protocol::is_pubkey(p) && seen.insert(p.clone()))
        .collect()
}
