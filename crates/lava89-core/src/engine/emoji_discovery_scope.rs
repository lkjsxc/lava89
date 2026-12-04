//! Finite relay filters for public emoji catalog scopes.
use crate::{
    engine::{emoji_home::Scope, protocol::Query},
    store::Store,
};
use lava89_nips::address::Coordinate;
use lava89_protocol::NostrFilter;
use std::collections::BTreeSet;

use super::super::{Reference, references};
pub(super) const DISCOVERY: usize = 16;
const FOLLOW_AUTHORS: usize = 64;
const FOLLOW_LIMIT: usize = 512;
pub(super) const SCOPED_LIMIT: usize = 128;

fn recent_filter(q: &Query) -> NostrFilter {
    if let Some(address) = q.target.as_deref().and_then(|a| Coordinate::parse(a).ok()) {
        return super::super::filter(&super::super::Reference {
            address,
            relay: None,
        });
    }
    NostrFilter {
        kinds: Some(vec![30030]),
        limit: Some(DISCOVERY as u64),
        ..Default::default()
    }
}

fn follow_authors(store: &Store, q: &Query) -> Vec<String> {
    let Some(account) = q.account.as_ref() else {
        return vec![];
    };
    let mut authors = vec![account.clone()];
    authors.extend(
        store
            .follows(account)
            .unwrap_or_default()
            .into_iter()
            .filter(|p| p != account)
            .take(FOLLOW_AUTHORS - 1),
    );
    authors
}

fn follow_filter(store: &Store, q: &Query) -> Option<NostrFilter> {
    let authors = follow_authors(store, q);
    (!authors.is_empty()).then_some(NostrFilter {
        authors: Some(authors),
        ..recent_filter(q)
    })
}

fn followed(store: &Store, q: &Query) -> Vec<String> {
    q.account
        .as_deref()
        .and_then(|a| store.follows(a))
        .unwrap_or_default()
        .into_iter()
        .filter(|p| q.account.as_ref() != Some(p))
        .take(FOLLOW_LIMIT)
        .collect()
}

pub(super) fn used_sets(store: &Store, q: &Query) -> Vec<Reference> {
    let mut seen = BTreeSet::new();
    followed(store, q)
        .into_iter()
        .filter_map(|author| store.replaceable(&author, 10030))
        .flat_map(|list| references(&list))
        .filter(|reference| seen.insert(reference.address.to_string()))
        .take(SCOPED_LIMIT)
        .collect()
}

pub(super) fn scope(q: &Query) -> Scope {
    q.filters.scope.clone().unwrap_or_default()
}
pub(super) fn scoped_filters(store: &Store, q: &Query) -> Vec<NostrFilter> {
    let with_authors = |authors: Vec<String>, limit| NostrFilter {
        authors: Some(authors),
        kinds: Some(vec![30030]),
        limit: Some(limit),
        ..Default::default()
    };
    if q.target.is_some() {
        return vec![recent_filter(q)];
    }
    match scope(q) {
        Scope::Recent => std::iter::once(recent_filter(q))
            .chain(follow_filter(store, q))
            .collect(),
        Scope::Following => q
            .account
            .as_deref()
            .and_then(|a| store.follows(a))
            .unwrap_or_default()
            .into_iter()
            .take(FOLLOW_LIMIT)
            .collect::<Vec<_>>()
            .chunks(FOLLOW_AUTHORS)
            .map(|c| with_authors(c.to_vec(), FOLLOW_AUTHORS as u64))
            .collect(),
        Scope::UsedByFollowing => followed(store, q)
            .chunks(FOLLOW_AUTHORS)
            .map(|authors| NostrFilter {
                authors: Some(authors.to_vec()),
                kinds: Some(vec![10030]),
                limit: Some(authors.len() as u64),
                ..Default::default()
            })
            .collect(),
        Scope::Mine => q
            .account
            .as_ref()
            .filter(|a| lava89_protocol::is_pubkey(a))
            .map(|a| with_authors(vec![a.clone()], SCOPED_LIMIT as u64))
            .into_iter()
            .collect(),
        Scope::Author { pubkey } => vec![with_authors(vec![pubkey], SCOPED_LIMIT as u64)],
    }
}
pub(crate) fn catalog_filter(store: &Store, q: &Query) -> NostrFilter {
    scoped_filters(store, q)
        .into_iter()
        .next()
        .unwrap_or_else(|| NostrFilter {
            authors: Some(vec![]),
            ..recent_filter(q)
        })
}
