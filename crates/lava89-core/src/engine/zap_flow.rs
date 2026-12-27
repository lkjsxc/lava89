//! The `zaps` source: a live flow of provider-authorized zap receipts.
//! `show` picks the scope: `following` (to or from people the reader follows),
//! `me` (to or from the reader), anything else is everyone the relays serve.
//! Raw receipts are only candidates: they drive relay paging and the existing
//! bounded provider demand. Rows, amounts, totals and rankings come from
//! `ledger`, which reads the canonical authorized receipt ledger alone.
use super::{
    protocol::{Query, Source},
    zaps::{Receipts, Sender, Shown, TrustedReceipt},
};
use crate::store::{Event, Store};
use lava89_protocol::NostrFilter;
use std::collections::HashSet;

/// Rows a flow keeps; relays are asked for the same page size.
pub(super) const LIMIT: usize = 200;
/// Retained receipts scanned for a scoped flow before structural checks.
const SCAN: usize = 1500;
/// Largest key list put in one relay filter.
const KEYS: usize = 1000;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Scope {
    Global,
    Following,
    Me,
}
pub(super) fn scope(q: &Query) -> Option<Scope> {
    (q.source == Source::Zaps).then_some(match q.filters.show.as_deref() {
        Some("following") => Scope::Following,
        Some("me") => Scope::Me,
        _ => Scope::Global,
    })
}

/// Keys a scoped flow follows; None for the global flow, empty when signed out.
fn keys(store: &Store, q: &Query) -> Option<Vec<String>> {
    let account = q.account.as_deref();
    match scope(q)? {
        Scope::Global => None,
        Scope::Me => Some(account.map(|a| vec![a.to_owned()]).unwrap_or_default()),
        Scope::Following => Some(
            account
                .and_then(|a| store.reader_follows(a))
                .map(|keys| keys.iter().take(KEYS).cloned().collect())
                .unwrap_or_default(),
        ),
    }
}

/// Receipts naming a key as recipient (`p`); `extra` adds the sender (`P`) filter.
pub(super) fn filter(store: &Store, q: &Query) -> Option<NostrFilter> {
    scope(q)?;
    let mut f = NostrFilter {
        kinds: Some(vec![9735]),
        limit: Some(LIMIT as u64),
        until: q.filters.until,
        ..Default::default()
    };
    if let Some(keys) = keys(store, q) {
        f.tags.insert("p".into(), keys);
    }
    Some(f)
}
/// The optional `P` tag names the payer; receipts without it are only found
/// through the recipient side or the global flow.
pub(super) fn extra(store: &Store, q: &Query) -> Vec<NostrFilter> {
    let Some(keys) = keys(store, q).filter(|k| !k.is_empty()) else {
        return vec![];
    };
    vec![NostrFilter {
        kinds: Some(vec![9735]),
        limit: Some(LIMIT as u64),
        until: q.filters.until,
        tags: [("P".into(), keys)].into_iter().collect(),
        ..Default::default()
    }]
}

fn tagged(event: &Event, name: &str, keys: &HashSet<&str>) -> bool {
    event.tags.iter().any(|t| {
        t.first().is_some_and(|n| n == name) && t.get(1).is_some_and(|v| keys.contains(v.as_str()))
    })
}
fn involves(receipt: &TrustedReceipt, keys: &HashSet<&str>) -> bool {
    keys.contains(receipt.recipient.as_str())
        || matches!(&receipt.payer, Sender::Public { pubkey } if keys.contains(pubkey.as_str()))
}
fn muted(receipt: &TrustedReceipt, muted: &HashSet<String>) -> bool {
    muted.contains(&receipt.recipient)
        || matches!(&receipt.payer, Sender::Public { pubkey } if muted.contains(pubkey))
}
pub(super) fn muted_people(
    store: &Store,
    q: &Query,
    private: &super::settings::PrivateLists,
) -> HashSet<String> {
    let Some(account) = q.account.as_deref() else {
        return HashSet::new();
    };
    let (mut tags, hidden) = store.reader_mute_tags(account, private);
    tags.extend(hidden);
    tags.into_iter()
        .filter(|t| t.first().is_some_and(|k| k == "p"))
        .filter_map(|t| t.get(1).cloned())
        .collect()
}

/// Scope-tagged raw receipts, newest first, unchecked: discovery only. They are
/// the native query rows (`query::events` for Source::Zaps), whose nearby
/// targets feed the bounded provider demand (zap_visible.rs). At most 2 * LIMIT.
/// Never an accounting input and never a gate on it: use `ledger`.
pub(super) fn candidates(store: &Store, q: &Query) -> Option<Vec<Event>> {
    let scope = scope(q)?;
    let keys = keys(store, q);
    let set: Option<HashSet<&str>> = keys
        .as_ref()
        .map(|k| k.iter().map(String::as_str).collect());
    if set.as_ref().is_some_and(HashSet::is_empty) {
        return Some(vec![]);
    }
    let base = crate::store::Query {
        kinds: vec![9735],
        until: q.filters.until,
        limit: if scope == Scope::Global {
            LIMIT * 2
        } else {
            SCAN
        },
        ..Default::default()
    };
    let mut candidates = store.feed(&base);
    if scope == Scope::Me {
        candidates.extend(store.feed(&crate::store::Query {
            mention: q.account.clone(),
            limit: LIMIT * 2,
            ..base.clone()
        }));
    }
    if let Some(set) = &set {
        candidates.retain(|e| tagged(e, "p", set) || tagged(e, "P", set));
    }
    candidates.sort_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
    candidates.dedup_by(|a, b| a.id == b.id);
    candidates.truncate(LIMIT * 2);
    Some(candidates)
}
pub(super) fn events(store: &Store, q: &Query) -> Option<Vec<Event>> {
    candidates(store, q)
}

/// The accounting-ready projection: the canonical provider-authorized receipt
/// of each retained payment in the ledger (one per payment key, so a republish
/// counts once, as the original), in scope, not muted and at or before `until`,
/// newest first, then at most LIMIT. It reads the ledger, not the raw candidate
/// window, so an authorized payment stays listed however many newer unchecked
/// receipts arrive. Receipts without a verdict, with a mismatched provider
/// check, or malformed, are not in the ledger. The reader's own flow also has the
/// ones whose wallet server could not be asked, marked: in the other scopes
/// anyone could fill the list with amounts nobody vouches for.
pub(super) fn ledger<'a>(
    store: &'a Store,
    q: &Query,
    private: &super::settings::PrivateLists,
    receipts: &'a Receipts,
) -> Option<Vec<Shown<'a>>> {
    let own = scope(q)? == Scope::Me;
    let keys = keys(store, q);
    let set: Option<HashSet<&str>> = keys
        .as_ref()
        .map(|k| k.iter().map(String::as_str).collect());
    if set.as_ref().is_some_and(HashSet::is_empty) {
        return Some(vec![]);
    }
    let hidden = muted_people(store, q, private);
    let until = q.filters.until.unwrap_or(u64::MAX);
    let row = |verified| move |receipt| Shown { receipt, verified };
    let claims = own.then(|| receipts.claims(store)).into_iter().flatten();
    let mut kept: Vec<Shown> = receipts
        .canonical_all(store)
        .map(row(true))
        .chain(claims.map(row(false)))
        .filter(|s| s.receipt.created_at <= until)
        .filter(|s| {
            set.as_ref().is_none_or(|set| involves(s.receipt, set)) && !muted(s.receipt, &hidden)
        })
        .collect();
    let order = |s: &Shown<'a>| (s.receipt.created_at, &s.receipt.id);
    kept.sort_by(|a, b| order(b).cmp(&order(a)));
    kept.truncate(LIMIT);
    Some(kept)
}

/// Raw receipts in the candidate window (the newest 2 * LIMIT in scope) that
/// do not resolve to an authorized payment: not checked yet, refused by the
/// recipient's provider check, or malformed. A count of raw events in that
/// window only, not of all retained unconfirmed receipts; shown as a count.
pub(super) fn unconfirmed(
    store: &Store,
    q: &Query,
    private: &super::settings::PrivateLists,
    receipts: &Receipts,
) -> usize {
    let own = scope(q) == Some(Scope::Me);
    let hidden = muted_people(store, q, private);
    let hidden: HashSet<&str> = hidden.iter().map(String::as_str).collect();
    candidates(store, q).map_or(0, |all| {
        all.iter()
            .filter(|e| !tagged(e, "p", &hidden) && !tagged(e, "P", &hidden))
            .filter(|e| receipts.canonical(store, &e.id).is_none())
            .filter(|e| !own || receipts.shown(store, &e.id).is_none())
            .count()
    })
}
