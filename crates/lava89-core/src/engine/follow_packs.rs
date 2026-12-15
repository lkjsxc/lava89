//! The `follow-packs` source: public NIP-51 follow packs (kind 39089) that the
//! reader's own relays serve; no indexer is asked. `show` picks the scope:
//! `following` (packs by people the reader follows), anything else is every pack
//! the relays return. A `target` address selects one pack. The store keeps the
//! best revision of each `kind:pubkey:d` address and refuses deleted ones, so a
//! replaced or deleted pack never becomes a row; packs by muted people are left
//! out. Members are the pack's valid, distinct `p` keys in tag order, at most
//! MEMBERS.
use super::{
    protocol::{Query, Source},
    settings::PrivateLists,
};
use crate::store::{Event, Query as StoreQuery, Store};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrFilter, is_pubkey};
use std::collections::HashSet;

pub const KIND: u64 = 39089;
/// Packs a scope keeps and asks relays for.
pub(super) const LIMIT: usize = 200;
/// Largest author list put in one relay filter (the reader's follows).
const KEYS: usize = 1000;
/// Members read from one pack; a longer pack is marked `limited`.
pub const MEMBERS: usize = 500;
/// Tags read from one pack before giving up on the rest.
const TAGS: usize = 4096;
const IDENTIFIER_BYTES: usize = 256;
pub(super) const ADDRESS_BYTES: usize = "39089:".len() + 64 + 1 + IDENTIFIER_BYTES;
const TITLE: usize = 120;
const DESCRIPTION: usize = 600;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Scope {
    Global,
    Following,
    One,
}
pub(super) fn scope(q: &Query) -> Option<Scope> {
    if q.source == Source::List
        && q.target
            .as_deref()
            .is_some_and(|t| t.split(':').next().and_then(|v| v.parse().ok()) == Some(KIND))
    {
        return Some(Scope::One);
    }
    // Any `target` selects one pack; one that is not a pack address finds none.
    (q.source == Source::FollowPacks).then_some(if q.target.is_some() {
        Scope::One
    } else if q.filters.show.as_deref() == Some("following") {
        Scope::Following
    } else {
        Scope::Global
    })
}
fn target(q: &Query) -> Option<Coordinate> {
    q.target
        .as_deref()
        .filter(|t| t.starts_with("39089:") && t.len() <= ADDRESS_BYTES)
        .and_then(|t| Coordinate::parse(t).ok())
        .filter(|c| is_pubkey(&c.pubkey) && !c.identifier.is_empty())
}
/// The people the reader follows, without the reader; empty when signed out.
fn follows(store: &Store, q: &Query, local: bool) -> Vec<String> {
    let account = q.account.as_deref();
    account
        .and_then(|a| {
            if local {
                store.reader_follows(a)
            } else {
                store.follow_keys(a)
            }
        })
        .map(|keys| {
            keys.iter()
                .filter(|k| Some(k.as_str()) != account)
                .take(if local { usize::MAX } else { KEYS })
                .cloned()
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn filter(store: &Store, q: &Query) -> Option<NostrFilter> {
    let mut f = NostrFilter {
        kinds: Some(vec![KIND]),
        limit: Some(LIMIT as u64),
        ..Default::default()
    };
    match scope(q)? {
        Scope::Global => {}
        // An empty author list asks for nothing; the view says why.
        Scope::Following => f.authors = Some(follows(store, q, false)),
        Scope::One => match target(q) {
            Some(c) => {
                f.authors = Some(vec![c.pubkey]);
                f.tags.insert("d".into(), vec![c.identifier]);
                // Keep the discovery limit here too. A relay matches any d tag.
            }
            None => f.authors = Some(vec![]),
        },
    }
    Some(f)
}

/// Resolve the first d tag through the store index. A relay #d match alone
/// also admits a different address with a second matching tag.
pub(super) fn selected(store: &Store, q: &Query, muted: &HashSet<String>) -> Option<Event> {
    let c = target(q)?;
    let event = store.addressed(&c)?;
    (identifier(&event)? == c.identifier && !muted.contains(&event.pubkey)).then_some(event)
}

/// Pending mutes apply immediately. A cancellable unmute cannot authorize a write.
pub(super) fn muted_people(store: &Store, q: &Query, private: &PrivateLists) -> HashSet<String> {
    let Some(account) = q.account.as_deref() else {
        return HashSet::new();
    };
    let mut muted: HashSet<_> = store
        .mute_previews(account)
        .filter(|(k, _, on)| *k == "p" && *on)
        .map(|(_, key, _)| key.to_owned())
        .collect();
    if let Some(list) = store.replaceable(account, 10000) {
        muted.extend(
            list.tags
                .iter()
                .chain(private.get(&list.id).into_iter().flatten())
                .filter(|tag| tag.first().is_some_and(|k| k == "p"))
                .filter_map(|tag| tag.get(1).cloned()),
        );
    }
    muted
}

pub(super) fn events(store: &Store, q: &Query, private: &PrivateLists) -> Option<Vec<Event>> {
    let scope = scope(q)?;
    let muted = muted_people(store, q, private);
    if scope == Scope::One {
        return Some(selected(store, q, &muted).into_iter().collect());
    }
    let query = StoreQuery {
        kinds: vec![KIND],
        authors: (scope == Scope::Following).then(|| follows(store, q, true).into_iter().collect()),
        // Walk the bounded resident store lazily. Invalid candidates do not spend a row.
        limit: usize::MAX,
        ..Default::default()
    };
    Some(
        store
            .feed_iter_since(&query, None)
            .filter(|e| !muted.contains(&e.pubkey) && identifier(e).is_some())
            .filter(|e| member_keys(e).next().is_some())
            .take(LIMIT)
            .collect(),
    )
}

fn first<'a>(event: &'a Event, name: &str) -> Option<&'a str> {
    event
        .tags
        .iter()
        .take(TAGS)
        .find(|t| t.first().is_some_and(|n| n == name))
        .and_then(|t| t.get(1))
        .map(String::as_str)
}
fn identifier(event: &Event) -> Option<&str> {
    first(event, "d").filter(|d| !d.is_empty() && d.len() <= IDENTIFIER_BYTES)
}
/// Plain one-paragraph text: control characters become spaces, runs of space
/// collapse, and the result is cut at `max` characters.
fn plain(raw: &str, max: usize) -> Option<String> {
    let text = raw
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let mut chars = text.chars();
    let cut: String = chars.by_ref().take(max).collect();
    (!cut.is_empty()).then(|| {
        if chars.next().is_some() {
            format!("{}…", cut.trim_end())
        } else {
            cut
        }
    })
}

fn member_keys(event: &Event) -> impl Iterator<Item = &String> {
    event
        .tags
        .iter()
        .take(TAGS)
        .filter(|t| t.first().is_some_and(|k| k == "p"))
        .filter_map(|t| t.get(1))
        .filter(|k| is_pubkey(k))
}

/// Valid, distinct public keys in signed order. This is also the list,
/// hydration and write policy, even for the pack's own author.
pub(super) fn members(event: &Event) -> (Vec<String>, bool) {
    let mut seen = HashSet::new();
    let mut keys: Vec<_> = member_keys(event)
        .filter(|k| seen.insert(*k))
        .take(MEMBERS + 1)
        .cloned()
        .collect();
    let limited = keys.len() > MEMBERS || event.tags.len() > TAGS;
    keys.truncate(MEMBERS);
    (keys, limited)
}

pub struct Pack {
    pub event: Event,
    pub address: String,
    pub identifier: String,
    pub title: String,
    pub description: Option<String>,
    pub image: Option<String>,
    pub members: Vec<String>,
    pub limited: bool,
}
pub fn parse(event: Event) -> Option<Pack> {
    let identifier = identifier(&event)?.to_owned();
    let (members, limited) = members(&event);
    let title = first(&event, "title")
        .or_else(|| first(&event, "name"))
        .and_then(|t| plain(t, TITLE))
        .or_else(|| plain(&identifier, TITLE))
        .unwrap_or_default();
    Some(Pack {
        address: format!("{KIND}:{}:{identifier}", event.pubkey),
        description: first(&event, "description")
            .or_else(|| first(&event, "summary"))
            .and_then(|d| plain(d, DESCRIPTION)),
        image: super::emoji_home::metadata(&event, "image", 2048),
        identifier,
        title,
        members,
        limited,
        event,
    })
}
