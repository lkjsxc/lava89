//! The `zaps` source: a live flow of structurally checked zap receipts.
//! `show` picks the scope: `following` (to or from people the reader follows),
//! `me` (to or from the reader), anything else is everyone the relays serve.
use super::{
    protocol::{Query, Source},
    zaps::{
        Sender,
        flow::{Flow, FlowReceipt},
    },
};
use crate::store::{Event, Store};
use lava89_protocol::NostrFilter;
use std::{collections::HashSet, sync::Arc};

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
fn involves(receipt: &FlowReceipt, keys: &HashSet<&str>) -> bool {
    keys.contains(receipt.recipient.as_str())
        || matches!(&receipt.payer, Sender::Public { pubkey } if keys.contains(pubkey.as_str()))
}
fn muted(receipt: &FlowReceipt, muted: &HashSet<String>) -> bool {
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

/// Scope-tagged receipts, newest first, not yet checked: the native rows and
/// the check queue. At most 2 * LIMIT.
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

/// Checked rows, newest first, at most LIMIT, one per (signer, payment hash):
/// the oldest seen wins, so a republished receipt cannot count twice.
/// Receipts not checked yet are left out until a later tick checks them.
pub(super) fn select(
    store: &Store,
    q: &Query,
    private: &super::settings::PrivateLists,
    flow: &Flow,
) -> Option<Vec<(Event, Arc<FlowReceipt>)>> {
    let keys = keys(store, q);
    let set: Option<HashSet<&str>> = keys
        .as_ref()
        .map(|k| k.iter().map(String::as_str).collect());
    let hidden = muted_people(store, q, private);
    let checked: Vec<_> = candidates(store, q)?
        .into_iter()
        .filter_map(|event| {
            let receipt = flow.verdict(&event.id)??;
            let out =
                set.as_ref().is_some_and(|s| !involves(&receipt, s)) || muted(&receipt, &hidden);
            (!out).then_some((event, receipt))
        })
        .collect();
    let mut seen = HashSet::new();
    let mut kept: Vec<_> = checked
        .into_iter()
        .rev()
        .filter(|(_, r)| seen.insert((r.signer.clone(), r.payment_hash.clone())))
        .collect();
    kept.reverse();
    kept.truncate(LIMIT);
    Some(kept)
}
