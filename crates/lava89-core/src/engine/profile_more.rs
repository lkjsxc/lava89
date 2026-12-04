//! Finite public profile reads. Private list content is never consulted here.
use super::protocol::{Query, Source};
use crate::{
    napplet::MANIFEST_KINDS,
    store::{Event, Store},
};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrFilter, is_event_id};
use std::collections::HashSet;

pub(super) const LIMIT: usize = 200;
pub(super) fn mode(q: &Query) -> Option<&str> {
    (q.source == Source::Profile)
        .then_some(q.filters.show.as_deref())
        .flatten()
        .filter(|s| matches!(*s, "relays" | "zaps" | "zaps-sent" | "napplets"))
}
pub(super) fn filter(q: &Query) -> Option<NostrFilter> {
    let owner = q.target.clone()?;
    let mut f = NostrFilter {
        limit: Some(LIMIT as u64),
        ..Default::default()
    };
    match mode(q)? {
        "relays" => {
            f.kinds = Some(vec![10002]);
            f.authors = Some(vec![owner]);
            f.limit = Some(1);
        }
        "napplets" => {
            f.kinds = Some(MANIFEST_KINDS.to_vec());
            f.authors = Some(vec![owner]);
        }
        "zaps" | "zaps-sent" => {
            f.kinds = Some(vec![9735]);
            f.tags.insert(
                if mode(q) == Some("zaps") { "p" } else { "P" }.into(),
                vec![owner],
            );
        }
        _ => return None,
    }
    Some(f)
}

// Candidate selection is bounded. The receipt validator, not its P tag or an
// unsigned JSON claim, establishes the payer and amount before projection.
pub(super) fn events(store: &Store, q: &Query) -> Option<Vec<Event>> {
    let owner = q.target.as_ref()?;
    let kind = mode(q)?;
    let query = match kind {
        "relays" => return Some(store.replaceable(owner, 10002).into_iter().collect()),
        "napplets" => crate::store::Query {
            kinds: MANIFEST_KINDS.to_vec(),
            authors: Some([owner.clone()].into_iter().collect()),
            limit: LIMIT,
            ..Default::default()
        },
        "zaps" | "zaps-sent" => crate::store::Query {
            kinds: vec![9735],
            mention: (kind == "zaps").then(|| owner.clone()),
            // Sent receipts have no author index for their payer. Include bounded
            // cached candidates even if their optional P tag is absent.
            limit: if kind == "zaps" { LIMIT } else { LIMIT * 5 },
            ..Default::default()
        },
        _ => return None,
    };
    let mut events = store.feed(&query);
    if kind == "zaps-sent" {
        events.retain(|event| {
            event
                .tags
                .iter()
                .any(|tag| tag.first().is_some_and(|v| v == "P") && tag.get(1) == Some(owner))
                || lava89_nips::event::unique(&event.tags, "description")
                    .ok()
                    .flatten()
                    .filter(|description| description.len() <= 64 * 1024)
                    .and_then(|description| {
                        serde_json::from_str::<serde_json::Value>(description).ok()
                    })
                    .is_some_and(|request| request["pubkey"].as_str() == Some(owner))
        });
    }
    events.truncate(LIMIT);
    Some(events)
}

#[derive(PartialEq, Eq, Hash)]
enum Pointer {
    Event(String),
    Address(String),
}

fn saved_pointers(store: &Store, owner: &str) -> Vec<Pointer> {
    let lists = store
        .replaceable(owner, 10003)
        .into_iter()
        .chain(store.feed(&crate::store::Query {
            authors: Some([owner.to_owned()].into_iter().collect()),
            kinds: vec![30003],
            limit: 16,
            ..Default::default()
        }));
    let mut seen = HashSet::new();
    // Only the signed public tags are read, never the encrypted list body.
    lists
        .flat_map(|event| event.tags.clone())
        .filter_map(|tag| {
            let value = tag.get(1)?;
            match tag.first()?.as_str() {
                "e" if is_event_id(value) => Some(Pointer::Event(value.clone())),
                "a" if Coordinate::parse(value)
                    .ok()
                    .is_some_and(|address| MANIFEST_KINDS.contains(&u64::from(address.kind))) =>
                {
                    Some(Pointer::Address(value.clone()))
                }
                _ => None,
            }
        })
        .filter(|p| {
            seen.insert(match p {
                Pointer::Event(v) => (false, v.clone()),
                Pointer::Address(v) => (true, v.clone()),
            })
        })
        .take(64)
        .collect()
}

pub(super) fn saved(store: &Store, owner: &str) -> Vec<Event> {
    saved_pointers(store, owner)
        .into_iter()
        .filter_map(|pointer| match pointer {
            Pointer::Event(id) => store.get(&id),
            Pointer::Address(address) => store.addressed(&Coordinate::parse(&address).ok()?),
        })
        .filter(|event| MANIFEST_KINDS.contains(&event.kind))
        .collect()
}

pub(super) fn saved_wants(store: &Store, q: &Query) -> Vec<NostrFilter> {
    if mode(q) != Some("napplets") {
        return vec![];
    }
    let Some(owner) = q.target.as_ref() else {
        return vec![];
    };
    let mut filters = vec![
        NostrFilter {
            authors: Some(vec![owner.clone()]),
            kinds: Some(vec![10003]),
            limit: Some(1),
            ..Default::default()
        },
        NostrFilter {
            authors: Some(vec![owner.clone()]),
            kinds: Some(vec![30003]),
            limit: Some(16),
            ..Default::default()
        },
    ];
    let mut ids = vec![];
    for pointer in saved_pointers(store, owner) {
        match pointer {
            Pointer::Event(id) if store.get(&id).is_none() => ids.push(id),
            Pointer::Address(value) => {
                let Ok(address) = Coordinate::parse(&value) else {
                    continue;
                };
                if store.addressed(&address).is_none() {
                    filters.push(NostrFilter {
                        kinds: Some(vec![u64::from(address.kind)]),
                        authors: Some(vec![address.pubkey]),
                        tags: [("d".into(), vec![address.identifier])]
                            .into_iter()
                            .collect(),
                        limit: Some(1),
                        ..Default::default()
                    });
                }
            }
            _ => {}
        }
    }
    if !ids.is_empty() {
        filters.push(NostrFilter {
            kinds: Some(MANIFEST_KINDS.to_vec()),
            ids: Some(ids),
            limit: Some(64),
            ..Default::default()
        });
    }
    filters
}
