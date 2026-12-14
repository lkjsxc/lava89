//! The `calendar` source: NIP-52 calendar events (kinds 31922 and 31923) that
//! the reader's own relays serve; no indexer is asked. `show: "following"`
//! keeps events by people the reader follows; anything else is every event the
//! relays return. A `target` address selects one event and its RSVPs (31925).
//! The store keeps the best revision of each `kind:pubkey:d` address and
//! refuses deleted ones, so a replaced or deleted event never becomes a row;
//! events by muted people are left out. `since` (the reader's local day start)
//! also asks for time-based events on that day and the next DAYS by their `D`
//! tags, so an upcoming event created long ago is still found. Rows come in
//! start order; the interface splits upcoming from past at its own clock.
use super::protocol::{Query, Source};
use crate::store::{Event, Query as StoreQuery, Store};
use lava89_nips::address::Coordinate;
use lava89_protocol::NostrFilter;
use std::collections::HashSet;

mod days;
pub mod geo;
pub mod parse;
pub mod rsvp;
mod text;
pub use parse::{CalendarEvent, DATE, Schedule, TIME};

/// Events a scope asks relays for, per filter.
pub(super) const LIMIT: usize = 200;
/// Retained events read for a scope: both filters' pages.
const SCAN: usize = 2 * LIMIT;
/// Days of `D` tags asked for from `since`.
pub const DAYS: u64 = 60;
/// Largest author list put in one relay filter (the reader's follows).
const KEYS: usize = 1000;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Scope {
    Global,
    Following,
    One,
}
pub(super) fn scope(q: &Query) -> Option<Scope> {
    // Any target selects one event; one that is not a calendar address selects nothing.
    (q.source == Source::Calendar).then_some(if q.target.is_some() {
        Scope::One
    } else if q.filters.show.as_deref() == Some("following") {
        Scope::Following
    } else {
        Scope::Global
    })
}
/// The selected calendar address of a `calendar` query, canonically spelled.
pub(super) fn target(q: &Query) -> Option<Coordinate> {
    if q.source != Source::Calendar {
        return None;
    }
    q.target.as_deref().and_then(rsvp::canonical)
}
/// The people the reader follows, without the reader; empty when signed out.
fn follows(store: &Store, q: &Query) -> Vec<String> {
    let account = q.account.as_deref();
    account
        .and_then(|a| store.reader_follows(a))
        .map(|keys| {
            keys.iter()
                .filter(|k| Some(k.as_str()) != account)
                .take(KEYS)
                .cloned()
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn filter(store: &Store, q: &Query) -> Option<NostrFilter> {
    let mut f = NostrFilter {
        kinds: Some(vec![DATE, TIME]),
        limit: Some(LIMIT as u64),
        ..Default::default()
    };
    match scope(q)? {
        Scope::Global => {}
        // An empty author list asks for nothing; the view says why.
        Scope::Following => f.authors = Some(follows(store, q)),
        Scope::One => {
            let Some(c) = target(q) else {
                f.authors = Some(vec![]);
                return Some(f);
            };
            f.kinds = Some(vec![u64::from(c.kind)]);
            f.authors = Some(vec![c.pubkey]);
            f.tags.insert("d".into(), vec![c.identifier]);
            f.limit = Some(1);
        }
    }
    Some(f)
}
/// The `D` days from `since` on: that day and the next DAYS.
fn days(q: &Query) -> Option<Vec<String>> {
    let day = q.filters.since? / 86_400;
    Some((day..=day + DAYS).map(|d| d.to_string()).collect())
}
/// The upcoming time-based events by `D` day, or one event's RSVPs.
pub(super) fn extra(store: &Store, q: &Query) -> Vec<NostrFilter> {
    let Some(scope) = scope(q) else {
        return vec![];
    };
    if scope == Scope::One {
        let Some(c) = target(q) else { return vec![] };
        return vec![NostrFilter {
            kinds: Some(vec![rsvp::KIND]),
            limit: Some(rsvp::LIMIT as u64),
            tags: [("a".into(), vec![c.to_string()])].into_iter().collect(),
            ..Default::default()
        }];
    }
    let Some(days) = days(q) else {
        return vec![];
    };
    let authors = (scope == Scope::Following).then(|| follows(store, q));
    if authors.as_ref().is_some_and(Vec::is_empty) {
        return vec![];
    }
    vec![NostrFilter {
        kinds: Some(vec![TIME]),
        authors,
        limit: Some(LIMIT as u64),
        tags: [("D".into(), days)].into_iter().collect(),
        ..Default::default()
    }]
}

/// Retained events in scope: at most SCAN newest revisions, and with `since`
/// at most SCAN more timed events on the asked `D` days, however old, so an
/// event the `D` filter found is not crowded out by newer ones.
pub(super) fn events(store: &Store, q: &Query) -> Option<Vec<Event>> {
    let authors = match scope(q)? {
        Scope::One => {
            // Only a valid event whose own address is the one asked for.
            return Some(
                target(q)
                    .and_then(|c| rsvp::event_at(store, &c.to_string()))
                    .into_iter()
                    .collect(),
            );
        }
        Scope::Following => Some(follows(store, q).into_iter().collect::<HashSet<_>>()),
        Scope::Global => None,
    };
    if authors.as_ref().is_some_and(HashSet::is_empty) {
        return Some(vec![]);
    }
    let mut out = store.feed(&StoreQuery {
        kinds: vec![DATE, TIME],
        authors: authors.clone(),
        limit: SCAN,
        ..Default::default()
    });
    if let Some(days) = days(q) {
        let seen: HashSet<String> = out.iter().map(|e| e.id.clone()).collect();
        let upcoming = store.feed(&StoreQuery {
            kinds: vec![TIME],
            authors,
            tag: Some(("D".into(), days)),
            limit: SCAN,
            ..Default::default()
        });
        out.extend(upcoming.into_iter().filter(|e| !seen.contains(&e.id)));
    }
    Some(out)
}

/// Rows of a scope: valid events without those by muted people, in start
/// order (ties by address). A selected event by a muted person is left out
/// too; its tab says the event is not available. Muted participants are
/// dropped from an event's list and count.
pub(super) fn select(
    store: &Store,
    q: &Query,
    private: &super::settings::PrivateLists,
) -> Option<Vec<CalendarEvent>> {
    let muted = super::zap_flow::muted_people(store, q, private);
    let mut out: Vec<CalendarEvent> = events(store, q)?
        .into_iter()
        .filter(|e| !muted.contains(&e.pubkey))
        .filter_map(parse::parse)
        .map(|mut c| {
            let before = c.people.len();
            c.people.retain(|p| !muted.contains(&p.pubkey));
            c.people_total -= before - c.people.len();
            c
        })
        .collect();
    out.sort_by(|a, b| (a.schedule.order(), &a.address).cmp(&(b.schedule.order(), &b.address)));
    Some(out)
}
