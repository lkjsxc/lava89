//! Visible-author hydration. At most 6000 authors per view, shared per relay.
use super::{
    Engine, View,
    protocol::{Query, Source},
};
use crate::store::{Event, Store};
use lava89_protocol::NostrFilter;
#[path = "hydration_context.rs"]
mod context;
use context::visit;
use std::collections::{BTreeMap, BTreeSet};

pub(super) type Authors = BTreeMap<String, BTreeSet<String>>;
pub(super) type FollowingAuthors = BTreeMap<String, Authors>;

// Retained history keeps its rows without hydrating every retained person at once.
fn person_window(view: &View, at: usize, len: usize) -> std::ops::Range<usize> {
    let end = at
        .saturating_add(view.after.saturating_add(1).min(60))
        .min(len);
    at.saturating_sub(view.before.min(60)).min(end)..end
}

pub(super) fn authors(
    store: &Store,
    view: &View,
    network: &super::network::Network,
    enabled: bool,
    private: &super::settings::PrivateLists,
) -> Authors {
    if matches!(view.query.source, Source::Following | Source::List) {
        let keys = if view.query.source == Source::Following {
            store
                .follow_keys(view.query.target.as_deref().unwrap_or(""))
                .unwrap_or_default()
        } else {
            super::list_events::events(store, &view.query, private)
                .first()
                .map(|e| {
                    let mut seen = BTreeSet::new();
                    super::settings::list_tags_for(e, private, view.query.account.as_deref())
                        .into_iter()
                        .filter(|t| t.first().is_some_and(|k| k == "p"))
                        .filter_map(|t| t.get(1).cloned())
                        .filter(|p| lava89_protocol::is_pubkey(p) && seen.insert(p.clone()))
                        .collect()
                })
                .unwrap_or_default()
        };
        let at = view
            .anchor
            .as_ref()
            .and_then(|key| keys.iter().position(|p| p == key))
            .unwrap_or(0);
        return keys[person_window(view, at, keys.len())]
            .iter()
            .cloned()
            .map(|p| (p, BTreeSet::new()))
            .collect();
    }
    if view.query.source == Source::Followers {
        let events = super::list_events::events(store, &view.query, private);
        let at = view
            .anchor
            .as_ref()
            .and_then(|key| {
                events
                    .iter()
                    .position(|e| super::rich::anchored(store, e, key, &view.query))
            })
            .unwrap_or(0);
        return window_authors(
            store,
            &view.query,
            events[person_window(view, at, events.len())].iter(),
            None,
        );
    }
    let window = super::window_memo::current(store, network, view, enabled, private);
    let shown: Vec<_> = window
        .events
        .iter()
        .filter(|event| {
            !super::windows::projection::unavailable(store, &view.query, event, private)
                && super::query::hidden_with_lists(store, &view.query, event, private).is_none()
        })
        .collect();
    view_authors(store, view, private, shown)
}

/// A native view's authors, its rows' named reposters (Order::for_view) included.
pub(super) fn view_authors<'a>(
    store: &Store,
    view: &View,
    private: &super::settings::PrivateLists,
    shown: impl IntoIterator<Item = &'a Event, IntoIter: Clone>,
) -> Authors {
    let order = super::time_window::Order::for_view(store, view, private);
    let mut out = window_authors(store, &view.query, shown.into_iter(), Some(&order));
    calendar_people(store, &view.query, private, &mut out);
    out
}

/// A selected calendar event shows its participants' and answerers' faces:
/// the people its row lists, never a muted one.
fn calendar_people(
    store: &Store,
    query: &Query,
    private: &super::settings::PrivateLists,
    out: &mut Authors,
) {
    use super::calendar_events::{rsvp, select, target};
    let Some(address) = target(query).map(|c| c.to_string()) else {
        return;
    };
    let Some(event) = select(store, query, private).and_then(|rows| rows.into_iter().next()) else {
        return;
    };
    let muted = super::zap_flow::muted_people(store, query, private);
    let answers = rsvp::tally(store, &address, &muted);
    for key in event
        .people
        .into_iter()
        .map(|p| p.pubkey)
        .chain(answers.into_iter().take(60).map(|a| a.pubkey))
    {
        out.entry(key).or_default();
    }
}

pub(super) fn window_authors<'a>(
    store: &Store,
    query: &Query,
    window: impl Iterator<Item = &'a Event> + Clone,
    headers: Option<&super::time_window::Order>,
) -> Authors {
    let mut out = Authors::new();
    // Reserve every row author before bounded recursive context hydration.
    for e in window.clone() {
        out.entry(e.pubkey.clone())
            .or_default()
            .extend(store.seen_on(&e.id).iter().cloned());
    }
    // Then each row's named reposters: the exact in-view representatives (Order), which the
    // first cached wrappers `visit` reads as general context need not include.
    for e in window.clone().filter(|_| headers.is_some()) {
        for repost in headers
            .into_iter()
            .flat_map(|o| o.representatives(&e.id).into_iter().take(3))
        {
            if out.len() < 6000 || out.contains_key(&repost.pubkey) {
                out.entry(repost.pubkey.clone())
                    .or_default()
                    .extend(store.seen_on(&repost.id).iter().cloned());
            }
        }
    }
    // A calendar event's own `p` tags may name muted people; `calendar_people`
    // adds the participants its row shows instead.
    if !matches!(query.source, Source::Followers | Source::Calendar) {
        for e in window {
            visit(store, e, 0, &mut out);
        }
    }
    if matches!(
        query.source,
        Source::Profile | Source::Following | Source::TheirHome
    ) && let Some(target) = &query.target
    {
        out.entry(target.clone()).or_default();
    }
    out
}

#[path = "hydration_profiles.rs"]
mod profiles;
impl Engine {
    pub(super) fn profile_wants(
        &self,
        now: u64,
        following: FollowingAuthors,
        policies: &mut super::weights::PlanWeights<'_>,
    ) -> Vec<(String, NostrFilter, Query)> {
        profiles::wants(self, now, following, policies)
    }
}

pub(super) fn implicit_people(query: &Query) -> bool {
    query.source == Source::People
        && query.filters.text.as_deref() == Some("")
        && query.filters.authors.is_none()
        && query.filters.from.as_ref().is_none_or(Vec::is_empty)
}

pub(super) fn people_wants(
    store: &Store,
    network: &super::network::Network,
    query: &Query,
    policies: &mut super::weights::PlanWeights<'_>,
    now: u64,
) -> Vec<NostrFilter> {
    let mut filters = people(store, query, policies);
    if implicit_people(query) {
        let profiles = network.metadata_freshness(0, now);
        for f in &mut filters {
            if f.kinds.as_deref() == Some(&[0])
                && let Some(authors) = &mut f.authors
            {
                authors.retain(|a| !profiles.fresh(store, a));
                f.limit = Some(authors.len() as u64);
            }
        }
        filters.retain(|f| {
            f.kinds.as_deref() != Some(&[0]) || f.authors.as_ref().is_some_and(|a| !a.is_empty())
        });
    }
    filters
}

pub(super) fn people(
    store: &Store,
    query: &Query,
    policies: &mut super::weights::PlanWeights<'_>,
) -> Vec<NostrFilter> {
    let authors = super::rich::authors(store, query).unwrap_or_else(|| {
        let account = query.account.as_deref();
        if query.filters.text.as_deref() != Some("") {
            return vec![];
        }
        let weights = std::cell::LazyCell::new(|| policies.get(account));
        super::mention_people::context(store, account, query.target.as_deref(), |key| {
            weights.person(key)
        })
    });
    if authors.is_empty() {
        vec![]
    } else {
        vec![NostrFilter {
            kinds: Some(vec![0]),
            authors: Some(authors.into_iter().take(32).collect()),
            limit: Some(32),
            ..Default::default()
        }]
    }
}
