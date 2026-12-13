//! NIP-53 live activities over the bounded store; no independent event collection.
//! `live` is the directory of kind 30311 activities the read relays serve; `stream`
//! is one activity (its `kind:pubkey:d` coordinate as target) and its kind 1311 chat.
//! The store keeps only the newest revision of each address and drops deleted and
//! expired events, so replaceable, deletion and expiration rules come from there.
use super::{
    protocol::{Query, Source},
    settings::PrivateLists,
};
use crate::store::{Event, Store};
use lava89_nips::{
    address::Coordinate,
    live::{self, Activity, Status},
};
use lava89_protocol::NostrFilter;
use std::collections::{HashMap, HashSet};

/// Activities a directory keeps; relays are asked for the same page size.
pub(super) const LIMIT: usize = 200;
/// Chat messages a stream keeps, newest first.
pub(super) const CHAT: usize = 200;
/// Newest chat messages scanned to date activity and fill a stream's chat.
const CHAT_SCAN: usize = 2000;
/// NIP-53: clients may treat `status=live` as ended after an hour without any update.
pub const FRESH: u64 = 3600;

/// Where an activity belongs in the directory, judged from what it says and how
/// recently anything happened. Stated `live` with nothing new for FRESH seconds
/// is `Quiet`: publishers often never send the final `ended` revision.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum State {
    Live,
    Planned,
    Quiet,
    Ended,
}
impl State {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Live => "live",
            Self::Planned => "planned",
            Self::Quiet => "quiet",
            Self::Ended => "ended",
        }
    }
}

/// `updated`: the newest of the revision's `created_at` and its newest chat message.
/// Planned activities stay planned until an hour after their start (or last update).
/// A missing or unknown status is never shown as on air.
pub fn state(a: &Activity, updated: u64, now: u64) -> State {
    match a.status() {
        Status::Ended => State::Ended,
        Status::Live if now <= updated.saturating_add(FRESH) => State::Live,
        Status::Planned if now <= a.starts.unwrap_or(0).max(updated).saturating_add(FRESH) => {
            State::Planned
        }
        Status::Unknown if a.ends.is_some_and(|end| end <= now) => State::Ended,
        _ => State::Quiet,
    }
}

/// The stream a `stream` query names; only kind 30311 coordinates qualify.
pub fn coordinate(target: Option<&str>) -> Option<Coordinate> {
    Coordinate::parse(target?)
        .ok()
        .filter(|c| c.kind == live::ACTIVITY)
}
pub fn valid(target: Option<&str>) -> bool {
    coordinate(target).is_some()
}
fn stream(q: &Query) -> Option<Coordinate> {
    (q.source == Source::Stream)
        .then(|| coordinate(q.target.as_deref()))
        .flatten()
}

/// The head relay filter: activities for the directory, chat for a stream.
pub(super) fn filter(q: &Query) -> Option<NostrFilter> {
    let mut f = NostrFilter {
        until: q.filters.until,
        ..Default::default()
    };
    match q.source {
        Source::Live => {
            f.kinds = Some(vec![live::ACTIVITY.into()]);
            f.limit = Some(LIMIT as u64);
        }
        Source::Stream => {
            f.kinds = Some(vec![live::CHAT.into()]);
            f.limit = Some(CHAT as u64);
            f.tags.insert("a".into(), vec![stream(q)?.to_string()]);
        }
        _ => return None,
    }
    Some(f)
}
/// A stream also needs its own newest revision, whatever page the chat is on.
pub(super) fn wants(q: &Query) -> Vec<NostrFilter> {
    stream(q)
        .map(|c| vec![super::thread::address_filter(c)])
        .unwrap_or_default()
}

fn activities(store: &Store, until: Option<u64>) -> Vec<Event> {
    store.feed(&crate::store::Query {
        kinds: vec![live::ACTIVITY.into()],
        until,
        limit: LIMIT,
        ..Default::default()
    })
}
fn chat_events(store: &Store) -> Vec<Event> {
    store.feed(&crate::store::Query {
        kinds: vec![live::CHAT.into()],
        limit: CHAT_SCAN,
        ..Default::default()
    })
}
/// Newest chat message time per activity coordinate, within the scanned window.
fn chat_times(store: &Store) -> HashMap<String, u64> {
    let mut times = HashMap::new();
    for e in chat_events(store) {
        if let Some(a) = live::chat_activity(&e.tags) {
            let at = times.entry(a.to_owned()).or_insert(0);
            *at = e.created_at.max(*at);
        }
    }
    times
}
fn chat(store: &Store, q: &Query, coordinate: &str) -> Vec<Event> {
    let until = q.filters.until.unwrap_or(u64::MAX);
    let mut out: Vec<Event> = chat_events(store)
        .into_iter()
        .filter(|e| e.created_at <= until && live::chat_activity(&e.tags) == Some(coordinate))
        .collect();
    out.truncate(CHAT);
    out
}

/// Native query rows (paging, windows, history): newest first, unranked.
pub(super) fn events(store: &Store, q: &Query) -> Option<Vec<Event>> {
    match q.source {
        Source::Live => Some(activities(store, q.filters.until)),
        Source::Stream => Some(
            stream(q)
                .map(|c| chat(store, q, &c.to_string()))
                .unwrap_or_default(),
        ),
        _ => None,
    }
}

/// One activity ready to draw.
pub struct Listed {
    pub event: Event,
    pub activity: Activity,
    pub state: State,
    /// Unix seconds: newest revision or chat message.
    pub updated: u64,
    pub chat_at: Option<u64>,
}
fn host_key(event: &Event, a: &Activity) -> String {
    a.host()
        .map_or_else(|| event.pubkey.clone(), |p| p.pubkey.clone())
}
fn shown(
    store: &Store,
    q: &Query,
    private: &PrivateLists,
    muted: &HashSet<String>,
    l: &Listed,
) -> bool {
    !muted.contains(&l.event.pubkey)
        && !muted.contains(&host_key(&l.event, &l.activity))
        && super::visibility::reason(store, q, &l.event, private).is_none()
}
fn list(now: u64, event: Event, chats: &HashMap<String, u64>) -> Option<Listed> {
    let activity = live::parse(&event.tags)?;
    let chat_at = chats
        .get(&format!("30311:{}:{}", event.pubkey, activity.identifier))
        .copied();
    let updated = event.created_at.max(chat_at.unwrap_or(0));
    Some(Listed {
        state: state(&activity, updated, now),
        event,
        activity,
        updated,
        chat_at,
    })
}

/// The directory: on air first (most viewers first), then planned (soonest first),
/// then quiet and ended (most recent first). Muted authors and hosts are left out.
pub fn directory(store: &Store, q: &Query, private: &PrivateLists) -> Vec<Listed> {
    if q.source != Source::Live {
        return vec![];
    }
    let now = store.clock_seconds();
    let chats = chat_times(store);
    let muted = super::zap_flow::muted_people(store, q, private);
    let mut out: Vec<Listed> = activities(store, q.filters.until)
        .into_iter()
        .filter_map(|e| list(now, e, &chats))
        .filter(|l| shown(store, q, private, &muted, l))
        .collect();
    out.sort_by(|a, b| {
        a.state
            .cmp(&b.state)
            .then_with(|| match a.state {
                State::Live => {
                    (b.activity.current, b.updated).cmp(&(a.activity.current, a.updated))
                }
                State::Planned => (a.activity.starts.unwrap_or(u64::MAX))
                    .cmp(&b.activity.starts.unwrap_or(u64::MAX)),
                _ => b.updated.cmp(&a.updated),
            })
            .then_with(|| a.event.id.cmp(&b.event.id))
    });
    out
}

/// The stream a `stream` query names, when its newest revision is retained and not muted.
pub fn focus(store: &Store, q: &Query, private: &PrivateLists) -> Option<Listed> {
    let c = stream(q)?;
    let event = store.addressed(&c)?;
    let chats = chat_times(store);
    let listed = list(store.clock_seconds(), event, &chats)?;
    let muted = super::zap_flow::muted_people(store, q, private);
    shown(store, q, private, &muted, &listed).then_some(listed)
}

/// The stream's chat, newest first, without muted or deleted messages.
pub fn messages(store: &Store, q: &Query, private: &PrivateLists) -> Vec<Event> {
    let muted = super::zap_flow::muted_people(store, q, private);
    events(store, q)
        .filter(|_| q.source == Source::Stream)
        .unwrap_or_default()
        .into_iter()
        .filter(|e| {
            !muted.contains(&e.pubkey) && super::visibility::reason(store, q, e, private).is_none()
        })
        .collect()
}

#[cfg(test)]
#[path = "live_test.rs"]
mod tests;
