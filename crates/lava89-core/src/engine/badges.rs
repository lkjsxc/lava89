//! The `badges` source (NIP-58), read-only, over the reader's read relays.
//! One view per query: a holder's badges (`pubkey`/`ref`, or `show` = `mine`),
//! one badge and who holds it (a `30009:` address or its naddr), badges people
//! the reader follows received (`following`), or badges awarded recently on the
//! read relays (anything else). Every earned badge rests on an award signed by
//! the badge's own issuer that names the holder (`lava89_protocol::nip58`);
//! anything else is left out, and counted when it claimed to be one.
use super::protocol::{Query, Source};
use crate::store::{Event, Query as StoreQuery, Store};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrFilter, is_pubkey, nip58};
use std::collections::{BTreeMap, BTreeSet, HashSet};

#[path = "badges_check.rs"]
mod check;
pub(crate) use check::{Status, held, listed, recipients};

/// Awards asked of relays per filter, and recipients kept for one badge.
pub(crate) const AWARDS: usize = 200;
/// Retained awards scanned for one view.
const SCAN: usize = 2000;
/// Badge rows at most.
pub(crate) const BADGES: usize = 120;
/// Follows put in one relay filter.
const KEYS: usize = 500;
/// Definitions and faces asked for at most.
const ADDRESSES: usize = 64;
const PROFILES: usize = 64;

#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) enum View {
    /// A person's badges; empty when signed out and asked for `mine`.
    Holder(String),
    /// One badge definition and its recipients.
    Badge(String),
    Following,
    Recent,
}

pub(crate) fn view(q: &Query) -> Option<View> {
    if q.source != Source::Badges {
        return None;
    }
    Some(match (q.target.as_deref(), q.filters.show.as_deref()) {
        (Some(t), _) if nip58::valid_address(t) => View::Badge(t.to_owned()),
        (Some(t), _) if is_pubkey(t) => View::Holder(t.to_owned()),
        // Neither a key nor a badge address: nobody's badges.
        (Some(_), _) => View::Holder(String::new()),
        (None, Some("mine")) => View::Holder(q.account.clone().unwrap_or_default()),
        (None, Some("following")) => View::Following,
        _ => View::Recent,
    })
}

/// The holder's profile-badges list: kind 10008, or the deprecated kind 30008
/// `profile_badges`, which NIP-58 asks clients to treat as the same list. The
/// newer one wins; on a tie, the current kind.
pub(crate) fn profile_list(store: &Store, holder: &str) -> Option<Event> {
    let current = store.replaceable(holder, nip58::KIND_PROFILE);
    let legacy = Coordinate::parse(&format!("30008:{holder}:{}", nip58::PROFILE_LEGACY_D))
        .ok()
        .and_then(|c| store.addressed(&c))
        .filter(|e| nip58::profile_list(e));
    match (current, legacy) {
        (Some(a), Some(b)) => Some(if b.created_at > a.created_at { b } else { a }),
        (a, b) => a.or(b),
    }
}

/// The newest retained definition at `address`, if it parses.
pub(crate) fn definition(store: &Store, address: &str) -> Option<nip58::Definition> {
    let event = store.addressed(&Coordinate::parse(address).ok()?)?;
    nip58::definition(&event).filter(|d| d.address == address)
}

/// Retained awards that can matter to `view`, newest first, unchecked.
pub(crate) fn awards(store: &Store, view: &View) -> Vec<Event> {
    let base = StoreQuery {
        kinds: vec![nip58::KIND_AWARD],
        limit: SCAN,
        ..Default::default()
    };
    match view {
        View::Holder(h) if h.is_empty() => vec![],
        View::Holder(h) => store.feed(&StoreQuery {
            mention: Some(h.clone()),
            ..base
        }),
        View::Badge(address) => store.feed(&StoreQuery {
            authors: nip58::issuer(address).map(|i| [i.to_owned()].into()),
            ..base
        }),
        View::Following | View::Recent => store.feed(&base),
    }
}

fn follows(store: &Store, q: &Query) -> Vec<String> {
    q.account
        .as_deref()
        .and_then(|a| store.reader_follows(a))
        .map(|keys| keys.iter().take(KEYS).cloned().collect())
        .unwrap_or_default()
}
fn ask(kinds: &[u64], limit: usize) -> NostrFilter {
    NostrFilter {
        kinds: Some(kinds.to_vec()),
        limit: Some(limit as u64),
        ..Default::default()
    }
}
fn tagged(mut f: NostrFilter, name: &str, values: Vec<String>) -> NostrFilter {
    f.tags.insert(name.into(), values);
    f
}
fn by(mut f: NostrFilter, authors: Vec<String>) -> NostrFilter {
    f.authors = Some(authors);
    f
}

/// Relay reads for one visible badges view, each with the query it serves.
pub(super) fn wants(store: &Store, q: &Query) -> Vec<(NostrFilter, Query)> {
    let Some(view) = view(q) else {
        return vec![];
    };
    let mut out: Vec<(NostrFilter, Query)> = vec![];
    let mut push = |f: NostrFilter| out.push((f, q.clone()));
    let mut addresses = BTreeSet::<String>::new();
    let mut people = BTreeSet::<String>::new();
    let mut hinted: Vec<(NostrFilter, Query)> = vec![];
    match &view {
        View::Holder(h) if h.is_empty() => return vec![],
        View::Holder(h) => {
            people.insert(h.clone());
            push(by(ask(&[nip58::KIND_PROFILE], 1), vec![h.clone()]));
            push(tagged(
                by(ask(&[nip58::KIND_PROFILE_LEGACY], 1), vec![h.clone()]),
                "d",
                vec![nip58::PROFILE_LEGACY_D.into()],
            ));
            push(tagged(
                ask(&[nip58::KIND_AWARD], AWARDS),
                "p",
                vec![h.clone()],
            ));
            for pair in profile_list(store, h)
                .map(|l| nip58::pairs(&l))
                .unwrap_or_default()
            {
                addresses.insert(pair.address.clone());
                if store.get(&pair.award).is_none() {
                    // The award may live only where the holder said it does.
                    let mut query = q.clone();
                    query.filters.relay_hints = pair
                        .relay
                        .as_deref()
                        .and_then(crate::engine::settings::strict_relay)
                        .into_iter()
                        .collect();
                    let mut f = ask(&[nip58::KIND_AWARD], 1);
                    f.ids = Some(vec![pair.award]);
                    hinted.push((f, query));
                }
            }
        }
        View::Badge(address) => {
            let issuer = nip58::issuer(address).unwrap_or_default().to_owned();
            people.insert(issuer.clone());
            push(tagged(
                by(ask(&[nip58::KIND_AWARD], AWARDS), vec![issuer]),
                "a",
                vec![address.clone()],
            ));
        }
        View::Following => {
            let keys = follows(store, q);
            if keys.is_empty() {
                return vec![];
            }
            push(tagged(ask(&[nip58::KIND_AWARD], AWARDS), "p", keys));
        }
        View::Recent => {
            push(ask(&[nip58::KIND_AWARD], AWARDS));
            push(ask(&[nip58::KIND_DEFINITION], 50));
        }
    }
    let hidden = HashSet::new();
    match &view {
        View::Badge(address) => {
            addresses.insert(address.clone());
            for r in recipients(store, &view, &hidden).into_iter().take(PROFILES) {
                people.insert(r.pubkey);
            }
        }
        View::Holder(h) => {
            for item in held(store, h, &hidden, |_| false).0 {
                addresses.insert(item.address);
            }
        }
        _ => {
            for item in listed(store, &view, &follows(store, q), &hidden) {
                addresses.insert(item.address);
            }
        }
    }
    let mut issuers = BTreeMap::<String, Vec<String>>::new();
    for address in addresses.into_iter().take(ADDRESSES) {
        if let Ok(c) = Coordinate::parse(&address) {
            people.insert(c.pubkey.clone());
            issuers.entry(c.pubkey).or_default().push(c.identifier);
        }
    }
    for (issuer, ids) in issuers {
        let limit = ids.len();
        push(tagged(
            by(ask(&[nip58::KIND_DEFINITION], limit), vec![issuer]),
            "d",
            ids,
        ));
    }
    let faces: Vec<String> = people.into_iter().take(PROFILES).collect();
    if !faces.is_empty() {
        let limit = faces.len();
        push(by(ask(&[0], limit), faces));
    }
    out.extend(hinted);
    out
}

/// The view's native rows: the retained awards it reads, newest first. The
/// interface draws `wire::badges` rows; these only drive windows and paging.
pub(super) fn events(store: &Store, q: &Query) -> Option<Vec<Event>> {
    let view = view(q)?;
    let mut events = awards(store, &view);
    events.truncate(AWARDS);
    Some(events)
}

/// The view's primary relay read (history and paging use it); an empty author
/// list asks for nothing when the view has nobody to read for.
pub(super) fn filter(store: &Store, q: &Query) -> Option<NostrFilter> {
    view(q)?;
    Some(
        wants(store, q)
            .into_iter()
            .map(|(f, _)| f)
            .find(|f| f.kinds.as_deref() == Some(&[nip58::KIND_AWARD]))
            .unwrap_or_else(|| by(ask(&[nip58::KIND_AWARD], 1), vec![])),
    )
}
