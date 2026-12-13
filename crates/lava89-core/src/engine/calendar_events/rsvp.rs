//! NIP-52 RSVPs (kind 31925) to one calendar event: the latest answer of each
//! person counts once, whatever its `d`. A status comes from the `status` tag,
//! or from the older `l` label in the `status` namespace. RSVPs by muted people
//! are left out. The reader's own answer is published with a `d` derived from
//! the event address, so a new answer replaces the old one on every device.
use crate::store::{Event, Query as StoreQuery, Store};
use lava89_protocol::compare_events_desc;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};

pub const KIND: u64 = 31925;
/// RSVPs asked for and read per event.
pub const LIMIT: usize = 500;
/// Retained RSVPs scanned for one event's answers.
const SCAN: usize = 4000;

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
fn answers(event: &Event, address: &str) -> bool {
    event
        .tags
        .iter()
        .any(|t| t.first().is_some_and(|n| n == "a") && t.get(1).is_some_and(|a| a == address))
}
pub fn status(event: &Event) -> Option<Status> {
    let tag = |name: &str| {
        event
            .tags
            .iter()
            .find(|t| t.first().is_some_and(|n| n == name))
    };
    if let Some(value) = tag("status").and_then(|t| t.get(1)) {
        return Status::parse(value);
    }
    event
        .tags
        .iter()
        .filter(|t| t.first().is_some_and(|n| n == "l"))
        .filter(|t| t.get(2).is_some_and(|ns| ns == "status"))
        .find_map(|t| t.get(1).and_then(|v| Status::parse(v)))
}

/// One person's latest answer.
pub struct Answer {
    pub pubkey: String,
    pub status: Status,
    pub at: u64,
}
/// The latest answer per person to `address`, newest first, without `muted` people.
pub fn tally(store: &Store, address: &str, muted: &HashSet<String>) -> Vec<Answer> {
    let mut latest: HashMap<String, Event> = HashMap::new();
    for event in store.feed(&StoreQuery {
        kinds: vec![KIND],
        limit: SCAN,
        ..Default::default()
    }) {
        if !answers(&event, address) || muted.contains(&event.pubkey) {
            continue;
        }
        match latest.get(&event.pubkey) {
            Some(old) if compare_events_desc(old, &event).is_le() => {}
            _ => {
                latest.insert(event.pubkey.clone(), event);
            }
        }
    }
    let mut out: Vec<Answer> = latest
        .into_values()
        .filter_map(|e| {
            Some(Answer {
                status: status(&e)?,
                at: e.created_at,
                pubkey: e.pubkey.clone(),
            })
        })
        .collect();
    out.sort_by(|a, b| (b.at, &a.pubkey).cmp(&(a.at, &b.pubkey)));
    out
}
/// The reader's latest RSVP event to `address`, any `d`.
pub fn mine(store: &Store, account: &str, address: &str) -> Option<Event> {
    store
        .feed(&StoreQuery {
            kinds: vec![KIND],
            authors: Some([account.to_owned()].into_iter().collect()),
            limit: LIMIT,
            ..Default::default()
        })
        .into_iter()
        .filter(|e| answers(e, address))
        .min_by(|a, b| compare_events_desc(a, b))
}
/// Tags of the reader's answer to the retained event at `address`.
pub fn tags(event: &Event, address: &str, status: &str) -> Result<Vec<Vec<String>>, &'static str> {
    let status = Status::parse(status).ok_or("rejected")?;
    let digest = Sha256::digest(address.as_bytes());
    let d: String = digest.iter().take(12).map(|b| format!("{b:02x}")).collect();
    Ok(vec![
        vec!["d".into(), format!("rsvp-{d}")],
        vec!["a".into(), address.to_owned()],
        vec!["e".into(), event.id.clone()],
        vec!["p".into(), event.pubkey.clone()],
        vec!["status".into(), status.name().into()],
    ])
}
/// The retained calendar event an answer is for.
pub fn event_at(store: &Store, address: &str) -> Option<Event> {
    let c = lava89_nips::address::Coordinate::parse(address).ok()?;
    matches!(u64::from(c.kind), super::DATE | super::TIME)
        .then(|| store.addressed(&c))
        .flatten()
}
/// Kind 31925, signed after the reader's previous answer so the new one wins.
pub fn prepare(store: &Store, account: &str, e: &mut lava89_protocol::UnsignedNostrEvent) {
    e.kind = KIND;
    let address = e
        .tags
        .iter()
        .find(|t| t.first().is_some_and(|n| n == "a"))
        .and_then(|t| t.get(1));
    if let Some(old) = address.and_then(|a| mine(store, account, a)) {
        e.created_at = e.created_at.max(old.created_at.saturating_add(1));
    }
}
