//! Ordinary note windows keep unavailable reposts for history and hydration,
//! but those wrappers have no row and cannot consume note positions or counts.
use crate::engine::settings::PrivateLists;
use crate::engine::{
    global::Held,
    protocol::{Query, Source},
};
use crate::store::{Event, Store};
use std::collections::BTreeSet;

pub(in crate::engine) fn unavailable(
    store: &Store,
    query: &Query,
    event: &Event,
    private: &PrivateLists,
) -> bool {
    if crate::engine::query::muted_repost(store, query, event, private) {
        return false;
    }
    if crate::engine::acts::activity(query) {
        return crate::engine::acts::resolve(store, event).note.is_none();
    }
    if crate::engine::query::profile_posts(query) {
        return crate::engine::acts::is_repost(event.kind)
            && crate::engine::acts::target(event).is_some_and(|id| store.lease(&id).is_none());
    }
    if query.source == Source::Custom {
        return event.kind == 6
            && !query
                .filters
                .applet
                .as_ref()
                .is_some_and(|read| read.events);
    }
    query.filters.notifications != Some(true)
        && matches!(
            query.source,
            Source::Home
                | Source::Global
                | Source::TheirHome
                | Source::Search
                | Source::Hashtag
                | Source::Relay
        )
        && matches!(event.kind, 6 | 16)
        // A collapsed row may be a repost that another repost actually targeted.
        && crate::engine::acts::reposts(store, &event.id).next().is_none()
}

pub(in crate::engine) fn fresh(
    store: &Store,
    query: &Query,
    events: &[Event],
    private: &PrivateLists,
) -> (usize, bool) {
    let mut rows = events
        .iter()
        .filter(|event| !unavailable(store, query, event, private));
    let Some(first) = rows.next() else {
        return (0, false);
    };
    let own = query.source == Source::Home
        && first.kind == 1
        && query.account.as_deref() == Some(first.pubkey.as_str());
    (1 + rows.count(), own)
}

/// At most 120 distinct missing final targets per raw window, independent of
/// visible-note references. Changing the window changes this bounded demand.
pub(in crate::engine) fn targets(
    events: &[Event],
    held: &[Option<Held>],
    store: &Store,
) -> Vec<String> {
    let mut seen = BTreeSet::new();
    events
        .iter()
        .zip(held)
        .filter(|(_, reason)| **reason == Some(Held::UnavailableRepost))
        .filter_map(|(event, _)| crate::engine::acts::resolve(store, event).missing)
        .filter(|id| lava89_protocol::is_event_id(id) && store.get(id).is_none())
        .filter(|id| seen.insert(id.clone()))
        .take(120)
        .collect()
}
