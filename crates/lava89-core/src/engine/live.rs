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
use std::collections::HashSet;

/// Activities a directory keeps; relays are asked for the same page size.
pub(super) const LIMIT: usize = 200;
/// Chat messages a stream keeps, newest first.
pub(super) const CHAT: usize = 200;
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

/// `updated`: the newest of the revision's `created_at` and its newest shown chat message.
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

/// The stream a `stream` query names; only kind 30311 coordinates qualify, in one spelling.
pub fn coordinate(target: Option<&str>) -> Option<Coordinate> {
    Coordinate::parse(&live::canonical(target?)?).ok()
}
pub fn valid(target: Option<&str>) -> bool {
    coordinate(target).is_some()
}
pub(super) fn stream(q: &Query) -> Option<Coordinate> {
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
/// Native query rows (paging, windows, history): newest first, unranked.
pub(super) fn events(store: &Store, q: &Query, private: &PrivateLists) -> Option<Vec<Event>> {
    match q.source {
        Source::Live => Some(activities(store, q.filters.until)),
        Source::Stream => Some(messages(store, q, private)),
        _ => None,
    }
}

/// Who hosts an activity. Only the publisher signed the event; a `p` tag marked Host is the
/// publisher's claim until the named key's NIP-53 proof over this coordinate verifies.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Host {
    /// No other host is named: the publisher hosts.
    Publisher,
    /// Named and confirmed by the host's own signature.
    Proven(String),
    /// Named by the publisher only.
    Claimed(String),
}
/// One activity ready to draw.
pub struct Listed {
    pub event: Event,
    pub activity: Activity,
    pub host: Host,
    pub state: State,
    /// Unix seconds: newest revision or shown chat message.
    pub updated: u64,
    pub chat_at: Option<u64>,
}
impl Listed {
    /// `30311:<publisher>:<d>`, the room its chat is indexed under.
    pub fn address(&self) -> String {
        format!(
            "{}:{}:{}",
            live::ACTIVITY,
            self.event.pubkey,
            self.activity.identifier
        )
    }
    /// The key drawn as host: a named host, proven or not, else the publisher.
    pub fn host_key(&self) -> &str {
        match &self.host {
            Host::Publisher => &self.event.pubkey,
            Host::Proven(key) | Host::Claimed(key) => key,
        }
    }
    /// Authority over the activity: its publisher, or a host that signed the coordinate.
    pub fn owned_by(&self, account: &str) -> bool {
        account == self.event.pubkey || self.host == Host::Proven(account.to_owned())
    }
}
/// Hidden when the reader mutes its publisher or the host it names, proven or not: naming a
/// muted person only ever hides a stream, so an unproven claim gains no reach this way.
pub(super) fn shown(
    store: &Store,
    q: &Query,
    private: &PrivateLists,
    muted: &HashSet<String>,
    l: &Listed,
) -> bool {
    !muted.contains(&l.event.pubkey)
        && !muted.contains(l.host_key())
        && super::visibility::reason(store, q, &l.event, private).is_none()
}
pub(super) fn list(
    store: &Store,
    now: u64,
    event: Event,
    muted: &HashSet<String>,
) -> Option<Listed> {
    let activity = live::parse(&event.tags)?;
    let address = format!(
        "{}:{}:{}",
        live::ACTIVITY,
        event.pubkey,
        activity.identifier
    );
    let host = match activity.host() {
        None => Host::Publisher,
        Some(p) if p.pubkey == event.pubkey => Host::Publisher,
        Some(p) if p.proven(&address) => Host::Proven(p.pubkey.clone()),
        Some(p) => Host::Claimed(p.pubkey.clone()),
    };
    let chat_at = chat_at(store, &address, muted, now);
    let updated = event.created_at.max(chat_at.unwrap_or(0));
    Some(Listed {
        state: state(&activity, updated, now),
        event,
        activity,
        host,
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
    let muted = super::zap_flow::muted_people(store, q, private);
    let mut out: Vec<Listed> = activities(store, q.filters.until)
        .into_iter()
        .filter_map(|e| list(store, now, e, &muted))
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

use super::live_chat::chat_at;
pub(super) use super::live_chat::{chat_open, draft_tags};
pub use super::live_chat::{focus, messages};

#[cfg(test)]
#[path = "live_test.rs"]
mod tests;
