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
use std::collections::HashSet;

#[path = "badges_check.rs"]
mod check;
#[path = "badges_reads.rs"]
mod reads;
pub(crate) use check::{Status, held, listed, recipients};
pub(super) use reads::wants;

/// Awards asked of relays per filter, and recipients kept for one badge.
pub(crate) const AWARDS: usize = 200;
/// Retained awards scanned for one view.
const SCAN: usize = 2000;
/// Badge rows at most.
pub(crate) const BADGES: usize = 120;
/// Follows put in one relay filter.
const KEYS: usize = 500;
/// Definitions and faces asked for at most.
pub(crate) const ADDRESSES: usize = 64;
pub(crate) const PROFILES: usize = 64;
/// Deletion targets (event ids or coordinates) asked for in one read.
pub(crate) const FENCES: usize = 120;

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

/// Every follow the Following rows and counts rest on, so their deletion
/// fences cover the same scope.
pub(crate) fn reader_scope(store: &Store, account: Option<&str>) -> Vec<String> {
    account
        .and_then(|a| store.reader_follows(a))
        .map(|keys| keys.to_vec())
        .unwrap_or_default()
}

/// The follows one relay filter asks awards for.
pub(crate) fn follows(store: &Store, q: &Query) -> Vec<String> {
    let mut keys = reader_scope(store, q.account.as_deref());
    keys.truncate(KEYS);
    keys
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
        reads::plan(store, q, &HashSet::new(), &mut HashSet::new())
            .into_iter()
            .map(|(f, _)| f)
            .find(|f| f.kinds.as_deref() == Some(&[nip58::KIND_AWARD]))
            .unwrap_or_else(|| NostrFilter {
                kinds: Some(vec![nip58::KIND_AWARD]),
                authors: Some(vec![]),
                limit: Some(1),
                ..Default::default()
            }),
    )
}
