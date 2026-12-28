pub(super) use super::query_predicates::{
    accepts, collapse_repost, matches_extra, profile_posts, signed_out,
};
pub(super) use super::query_store::store_query;
use super::{
    protocol::{Query, Source},
    settings::PrivateLists,
};
use crate::{
    kinds::policy,
    store::{Event, Store},
};
use lava89_protocol::tags::tag_values;
/// Published articles authored by the reader's follows, not the reader or reposts.
pub(super) fn followed_articles(q: &Query) -> bool {
    q.source == Source::Home && q.filters.show.as_deref() == Some("articles")
}

pub use super::query_filter::filter;
pub(super) use super::query_filter::local_filter;
/// Selection under the account's public mutes only; views pass their private lists to `events_for`.
pub fn events(store: &Store, q: &Query) -> Vec<Event> {
    events_for(store, q, &PrivateLists::default())
}
pub(super) fn events_for(store: &Store, q: &Query, private: &PrivateLists) -> Vec<Event> {
    select(store, q, private, true)
}
pub(super) fn select(
    store: &Store,
    q: &Query,
    private: &PrivateLists,
    collapse_acts: bool,
) -> Vec<Event> {
    select_projected(store, q, private, collapse_acts, |event, _| event)
}
/// The notifications of one kind among `events`. The kind is matched in the index: the replies
/// and mentions a reader collects are never decoded for it.
pub(super) fn notified(store: &Store, q: &Query, kind: u64) -> Vec<Event> {
    let mixed = matches!(q.source, Source::Home | Source::Global | Source::TheirHome)
        && q.filters.notifications == Some(true)
        && !followed_articles(q);
    if signed_out(q) || !(mixed || q.source == Source::Notifications) {
        return vec![];
    }
    let mut news = q.clone();
    news.source = Source::Notifications;
    news.filters.notifications = None;
    let mut f = local_filter(store, &news);
    f.kinds = Some(
        f.kinds
            .into_iter()
            .flatten()
            .filter(|k| *k == kind)
            .collect(),
    );
    if f.kinds.as_ref().is_some_and(Vec::is_empty) {
        return vec![];
    }
    let authors = super::rich::authors(store, &news);
    let mut events = store.feed_since(&store_query(&f, store.len()), f.since);
    events.retain(|e| accepts(store, &news, e, &f, &authors));
    events
}
pub(super) fn events_with_placement(
    store: &Store,
    q: &Query,
    private: &PrivateLists,
) -> Vec<(Event, u64)> {
    select_projected(store, q, private, true, |event, repost| {
        let at = repost.map_or(event.created_at, |repost| repost.created_at);
        (event, at)
    })
}
pub(super) fn events_with_repost(
    store: &Store,
    q: &Query,
    private: &PrivateLists,
) -> Vec<(Event, Option<Event>)> {
    select_projected(store, q, private, true, |event, repost| {
        (event, repost.cloned())
    })
}
fn select_projected<T>(
    store: &Store,
    q: &Query,
    private: &PrivateLists,
    collapse_acts: bool,
    project: impl Fn(Event, Option<&Event>) -> T,
) -> Vec<T> {
    let authored = |event: Event| project(event, None);
    if signed_out(q) {
        return vec![];
    }
    if let Some(events) = super::profile_more::events(store, q) {
        return events.into_iter().map(authored).collect();
    }
    if let Some(events) = super::live::events(store, q, private) {
        return events.into_iter().map(authored).collect();
    }
    if let Some(events) = super::badges::events(store, q) {
        return events.into_iter().map(authored).collect();
    }
    if let Some(events) = super::zap_flow::events(store, q) {
        return events.into_iter().map(authored).collect();
    }
    if let Some(events) = super::calendar_events::events(store, q) {
        return events.into_iter().map(authored).collect();
    }
    if let Some(events) = super::follow_packs::events(store, q, private) {
        return events.into_iter().map(authored).collect();
    }
    if q.source == Source::Pins {
        return super::pins::events(store, q)
            .into_iter()
            .map(authored)
            .collect();
    }
    if matches!(q.source, Source::Channels | Source::People) {
        return vec![];
    }
    if q.source == Source::Thread {
        let Some(focus) = q
            .target
            .as_deref()
            .and_then(|target| super::thread::focus(store, target))
        else {
            return vec![];
        };
        return super::thread::ordered(store, &focus)
            .into_iter()
            .filter(|e| {
                matches_extra(e, q)
                    && super::rich::authors(store, q)
                        .as_ref()
                        .is_none_or(|a| a.contains(&e.pubkey))
            })
            .map(authored)
            .collect();
    }
    let f = local_filter(store, q);
    let mut events = if q.source == Source::Custom {
        super::custom_feed::runtime::events(store, q)
    } else if q.source == Source::Channel {
        store.referencing(q.target.as_deref().unwrap_or(""))
    } else {
        store.feed_since(&store_query(&f, store.len()), f.since)
    };
    if q.source == Source::Bookmarks {
        events = q
            .account
            .as_deref()
            .and_then(|a| store.replaceable(a, 10003))
            .map(|e| {
                tag_values(&e, "e")
                    .iter()
                    .filter_map(|id| store.get(id))
                    .collect()
            })
            .unwrap_or_default();
    }
    let authors = super::rich::authors(store, q);
    let terms = super::search_terms::Plan::new(store, q);
    events.retain(|e| accepts(store, q, e, &f, &authors) && terms.matches(store, e));
    events.sort_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
    if !followed_articles(q)
        && q.filters.notifications == Some(true)
        && matches!(q.source, Source::Home | Source::Global | Source::TheirHome)
    {
        let mut news = q.clone();
        news.source = Source::Notifications;
        news.filters.notifications = None;
        events.extend(events_for(store, &news, private));
        events.sort_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
    }
    if q.source == Source::Profile && q.filters.show.as_deref() == Some("all") {
        return events
            .into_iter()
            .filter(|e| policy(e.kind).openable)
            .map(authored)
            .collect();
    }
    if collapse_acts && super::acts::activity(q) {
        return super::acts::representatives(store, events)
            .into_iter()
            .map(authored)
            .collect();
    }
    let mut seen = std::collections::HashSet::new();
    events
        .into_iter()
        .filter_map(|event| {
            let shown = collapse_repost(store, q, event.clone(), private)?;
            let repost = (shown.id != event.id).then_some(&event);
            (policy(shown.kind).openable && seen.insert(shown.id.clone()))
                .then(|| project(shown, repost))
        })
        .collect()
}
pub use super::query_hidden::{hidden, hidden_with_lists};
pub(super) use super::query_hidden::{matches_note, muted_repost};
