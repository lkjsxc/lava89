//! NIP-52 RSVPs (kind 31925) to one calendar event. An RSVP counts only when it
//! is well formed: its first `d` tag has a value (the store's identity rule),
//! every `a` tag names the same canonical calendar address, and it carries one
//! known status (the `status` tag, or the older `l` label in the `status`
//! namespace). Among the revisions the store retains, a newer malformed RSVP
//! does not hide an older valid one under another `d`; at the same `d` the
//! store keeps only the newest revision, valid or not. The latest valid answer
//! of each person counts once, whatever its `d`; RSVPs by muted people are left
//! out. The tally reads the newest SCAN retained RSVPs to the asked address,
//! picked before that bound, so unrelated answers cannot crowd it out; the
//! reader's own answer is found among all of theirs. The reader's own answer is
//! published with a `d` derived from the event address, so a new answer
//! replaces the old one on every device; it is built on both the latest valid
//! answer and whatever the store holds at that `d` (see `Base`).
use crate::store::{Event, Query as StoreQuery, Store};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrEvent, UnsignedNostrEvent, compare_events_desc, is_pubkey};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};

mod base;
pub use base::{Base, head, own};

pub const KIND: u64 = 31925;
/// RSVPs to one event asked of relays.
pub const LIMIT: usize = 500;
/// Retained RSVPs to one address read for its answers.
const SCAN: usize = 4000;
/// Longest calendar identifier accepted, as in `parse`.
pub const IDENTIFIER: usize = 256;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Status {
    Accepted,
    Tentative,
    Declined,
}
impl Status {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "accepted" => Some(Self::Accepted),
            "tentative" => Some(Self::Tentative),
            "declined" => Some(Self::Declined),
            _ => None,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::Accepted => "accepted",
            Self::Tentative => "tentative",
            Self::Declined => "declined",
        }
    }
}

/// The calendar address `value` names, only when spelled canonically: a
/// calendar kind in plain decimal, a lowercase key and a non-empty identifier.
pub fn canonical(value: &str) -> Option<Coordinate> {
    let c = Coordinate::parse(value).ok()?;
    (matches!(u64::from(c.kind), super::DATE | super::TIME)
        && is_pubkey(&c.pubkey)
        && !c.identifier.is_empty()
        && c.identifier.len() <= IDENTIFIER
        && c.to_string() == value)
        .then_some(c)
}
/// The one value of tag `name`: present, and repeated by every such tag.
fn only<'a>(tags: &'a [Vec<String>], name: &str) -> Option<&'a str> {
    let mut values = tags
        .iter()
        .filter(|t| t.first().is_some_and(|n| n == name))
        .map(|t| t.get(1).map(String::as_str));
    let first = values.next()??;
    values.all(|v| v == Some(first)).then_some(first)
}
/// The address an RSVP (signed or not) answers, if it names exactly one.
pub fn address_of(tags: &[Vec<String>]) -> Option<&str> {
    only(tags, "a")
}
pub fn status(event: &NostrEvent) -> Option<Status> {
    if event
        .tags
        .iter()
        .any(|t| t.first().is_some_and(|n| n == "status"))
    {
        return Status::parse(only(&event.tags, "status")?);
    }
    let mut labels = event
        .tags
        .iter()
        .filter(|t| t.first().is_some_and(|n| n == "l"))
        .filter(|t| t.get(2).is_some_and(|ns| ns == "status"))
        .map(|t| t.get(1).and_then(|v| Status::parse(v)));
    let first = labels.next()??;
    labels.all(|s| s == Some(first)).then_some(first)
}
/// The address and status of a well-formed RSVP.
pub fn valid(event: &NostrEvent) -> Option<(&str, Status)> {
    if event.kind != KIND {
        return None;
    }
    let d = event
        .tags
        .iter()
        .find(|t| t.first().is_some_and(|n| n == "d"))?;
    if d.get(1).is_none_or(String::is_empty) {
        return None;
    }
    let address = address_of(&event.tags)?;
    canonical(address)?;
    Some((address, status(event)?))
}
fn to(address: &str, authors: Option<HashSet<String>>, limit: usize) -> StoreQuery {
    StoreQuery {
        kinds: vec![KIND],
        authors,
        tag: Some(("a".into(), vec![address.to_owned()])),
        limit,
        ..Default::default()
    }
}

/// One person's latest answer.
pub struct Answer {
    pub pubkey: String,
    pub status: Status,
    pub at: u64,
}
/// The latest valid answer per person to `address`, newest first, without
/// `muted` people. Reads the newest SCAN retained RSVPs to that address; an
/// older answer behind them is not counted.
pub fn tally(store: &Store, address: &str, muted: &HashSet<String>) -> Vec<Answer> {
    let mut latest: HashMap<String, (Event, Status)> = HashMap::new();
    for event in store.feed(&to(address, None, SCAN)) {
        if muted.contains(&event.pubkey) {
            continue;
        }
        let Some(status) = valid(&event).filter(|(a, _)| *a == address).map(|(_, s)| s) else {
            continue;
        };
        match latest.get(&event.pubkey) {
            Some((old, _)) if compare_events_desc(old, &event).is_le() => {}
            _ => {
                latest.insert(event.pubkey.clone(), (event, status));
            }
        }
    }
    let mut out: Vec<Answer> = latest
        .into_values()
        .map(|(e, status)| Answer {
            status,
            at: e.created_at,
            pubkey: e.pubkey.clone(),
        })
        .collect();
    out.sort_by(|a, b| (b.at, &a.pubkey).cmp(&(a.at, &b.pubkey)));
    out
}
/// The reader's latest valid answer to `address`, any `d`, among every retained
/// RSVP of theirs to it: read newest first, stopping only once older than the
/// best valid answer found.
pub fn mine(store: &Store, account: &str, address: &str) -> Option<(Event, Status)> {
    let query = to(address, Some([account.to_owned()].into()), usize::MAX);
    let mut best: Option<(Event, Status)> = None;
    for e in store.feed_iter_since(&query, None) {
        if best
            .as_ref()
            .is_some_and(|(b, _)| e.created_at < b.created_at)
        {
            break;
        }
        let Some(status) = valid(&e).filter(|(a, _)| *a == address).map(|(_, s)| s) else {
            continue;
        };
        if best
            .as_ref()
            .is_none_or(|(b, _)| compare_events_desc(&e, b).is_lt())
        {
            best = Some((e, status));
        }
    }
    best
}
/// The `d` of the reader's answer to `address`: the same on every device.
pub fn identifier(address: &str) -> String {
    let digest = Sha256::digest(address.as_bytes());
    let d: String = digest.iter().take(12).map(|b| format!("{b:02x}")).collect();
    format!("rsvp-{d}")
}
/// Tags of the reader's answer to the retained event at `address`.
pub fn tags(event: &Event, address: &str, status: &str) -> Result<Vec<Vec<String>>, &'static str> {
    let status = Status::parse(status).ok_or("rejected")?;
    Ok(vec![
        vec!["d".into(), identifier(address)],
        vec!["a".into(), address.to_owned()],
        vec!["e".into(), event.id.clone()],
        vec!["p".into(), event.pubkey.clone()],
        vec!["status".into(), status.name().into()],
    ])
}
/// The retained calendar event at the canonical `address`: a valid calendar
/// event whose own address is exactly `address`.
pub fn event_at(store: &Store, address: &str) -> Option<Event> {
    let event = store.addressed(&canonical(address)?)?;
    let parsed = super::parse::parse(event.clone())?;
    (parsed.address == address).then_some(event)
}
/// Kind 31925 from the asked `a` and `status` alone: every other tag is made
/// here. It is dated after its `Base` so the new answer wins; the base's key is
/// returned, and the signed event must still be built on the same base.
pub fn prepare(
    store: &Store,
    account: &str,
    e: &mut UnsignedNostrEvent,
) -> Result<String, &'static str> {
    let address = only(&e.tags, "a").ok_or("rejected")?.to_owned();
    let status = only(&e.tags, "status").ok_or("rejected")?.to_owned();
    let target = event_at(store, &address).ok_or("not-found")?;
    e.kind = KIND;
    e.content.clear();
    e.tags = tags(&target, &address, &status)?;
    let base = Base::read(store, account, &address);
    e.created_at = e.created_at.max(base.floor()?);
    Ok(base.key())
}
