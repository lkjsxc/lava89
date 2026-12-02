//! Visible catalog wants and bounded projection. Public sets never confer membership.
use super::{
    Engine, MAX_IDENTIFIER, MAX_ROWS, MAX_SETS, MAX_TAGS, entries, label, limits, references,
};
use crate::{
    engine::protocol::{Query, Source},
    store::{Event, Query as StoreQuery, Store},
};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrFilter, emoji_set_address};
use std::collections::{BTreeMap, BTreeSet};

const DISCOVERY: usize = 16;
const FOLLOW_AUTHORS: usize = 64;

pub(crate) fn catalog_mode(q: &Query) -> bool {
    q.source == Source::Emoji && q.filters.show.as_deref() == Some("emoji-sets")
}

pub(crate) fn catalog_filter(q: &Query) -> NostrFilter {
    if let Some(address) = q.target.as_deref().and_then(|a| Coordinate::parse(a).ok()) {
        return super::filter(&super::Reference {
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
        ..catalog_filter(q)
    })
}

fn list_filter(account: &str, kind: u64) -> NostrFilter {
    NostrFilter {
        authors: Some(vec![account.into()]),
        kinds: Some(vec![kind]),
        limit: Some(1),
        ..Default::default()
    }
}

pub(super) fn wants(store: &Store, q: &Query) -> Vec<(NostrFilter, Query)> {
    let mut wants = vec![(catalog_filter(q), q.clone())];
    if let Some(account) = q
        .account
        .as_deref()
        .filter(|p| lava89_protocol::is_pubkey(p))
    {
        wants.push((list_filter(account, 10030), q.clone()));
        if q.target.is_none() {
            wants.push((list_filter(account, 3), q.clone()));
            if let Some(filter) = follow_filter(store, q) {
                wants.push((filter, q.clone()));
            }
            if let Some(list) = store.replaceable(account, 10030) {
                for reference in references(&list).into_iter().take(MAX_SETS) {
                    let mut query = q.clone();
                    query.filters.relay_hints = reference.relay.iter().cloned().collect();
                    wants.push((super::filter(&reference), query));
                }
            }
        }
    }
    let authors: BTreeSet<_> = candidates(store, q)
        .into_iter()
        .map(|e| e.pubkey.clone())
        .collect();
    if !authors.is_empty() {
        wants.push((
            NostrFilter {
                kinds: Some(vec![0]),
                limit: Some(authors.len() as u64),
                authors: Some(authors.into_iter().collect()),
                ..Default::default()
            },
            q.clone(),
        ));
    }
    wants
}

fn valid_address(event: &Event) -> Option<String> {
    // Do not allocate an arbitrary-size coordinate, even for a verified event.
    let d = event
        .tags
        .iter()
        .take(MAX_TAGS)
        .find(|t| t.first().is_some_and(|v| v == "d"))?
        .get(1)?;
    if d.is_empty() || d.len() > MAX_IDENTIFIER {
        return None;
    }
    emoji_set_address(event)
}

fn candidates(store: &Store, q: &Query) -> Vec<Event> {
    if let Some(target) = &q.target {
        return Coordinate::parse(target)
            .ok()
            .and_then(|c| store.addressed(&c))
            .filter(|e| valid_address(e).as_ref() == Some(target))
            .into_iter()
            .collect();
    }
    let mut selected = BTreeMap::<String, Event>::new();
    let mut insert = |event: Event| {
        if let Some(address) = valid_address(&event)
            && selected
                .get(&address)
                .is_none_or(|old| (event.created_at, &old.id) > (old.created_at, &event.id))
        {
            selected.insert(address, event);
        }
    };
    for authors in [None, Some(follow_authors(store, q).into_iter().collect())] {
        if authors
            .as_ref()
            .is_some_and(std::collections::HashSet::is_empty)
        {
            continue;
        }
        for event in store.feed(&StoreQuery {
            kinds: vec![30030],
            authors,
            limit: DISCOVERY,
            ..Default::default()
        }) {
            insert(event);
        }
    }
    if let Some(list) = q
        .account
        .as_deref()
        .and_then(|a| store.replaceable(a, 10030))
    {
        for reference in references(&list).into_iter().take(MAX_SETS) {
            if let Some(event) = store.addressed(&reference.address) {
                insert(event);
            }
        }
    }
    let mut events: Vec<_> = selected.into_values().collect();
    events.sort_by(|a, b| {
        b.created_at
            .cmp(&a.created_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    events
}

pub(crate) struct CatalogSet {
    pub address: String,
    pub identifier: String,
    pub event: Event,
    pub title: String,
    pub saved: bool,
    pub emojis: Vec<super::Entry>,
    pub limited: bool,
}

pub(crate) fn catalog(store: &Store, q: &Query) -> Vec<CatalogSet> {
    let list = q
        .account
        .as_deref()
        .and_then(|a| store.replaceable(a, 10030));
    let saved: BTreeSet<_> = list
        .as_ref()
        .map(|list| {
            references(list)
                .into_iter()
                .map(|r| r.address.to_string())
                .collect()
        })
        .unwrap_or_default();
    candidates(store, q)
        .into_iter()
        .filter_map(|event| {
            let address = valid_address(&event)?;
            let identifier = Coordinate::parse(&address).ok()?.identifier;
            let title = label(&event, &identifier);
            let emojis = entries(&event, &title);
            let limited = limits::limited(&event) || emojis.len() == MAX_ROWS;
            Some(CatalogSet {
                saved: saved.contains(&address),
                address,
                identifier,
                title,
                event,
                emojis,
                limited,
            })
        })
        .collect()
}

pub(crate) fn catalog_settled(engine: &Engine, q: &Query) -> bool {
    if engine.network.verifying {
        return false;
    }
    let mut filters = vec![catalog_filter(q)];
    if q.target.is_none()
        && let Some(filter) = follow_filter(&engine.store, q)
    {
        filters.push(filter);
    }
    filters.iter().all(|filter| {
        let mut requests = engine
            .network
            .requests
            .values()
            .filter(|r| &r.page_filter == filter)
            .peekable();
        requests.peek().is_some()
            && requests.all(|r| r.asked && (r.eose || r.page_eose) && !r.verification_retry)
    })
}
