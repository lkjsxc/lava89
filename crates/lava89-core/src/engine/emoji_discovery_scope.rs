//! Finite relay filters for public emoji catalog scopes.
use crate::{
    engine::{emoji_home::Scope, protocol::Query},
    store::Store,
};
use lava89_nips::address::Coordinate;
use lava89_protocol::NostrFilter;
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
