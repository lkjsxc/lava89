//! Visible catalog wants and bounded projection. Public sets never confer membership.
use super::{
    Engine, MAX_IDENTIFIER, MAX_ROWS, MAX_SETS, MAX_TAGS, entries, label, limits, references,
};
use crate::{
    engine::{
        emoji_home::Scope,
        protocol::{Query, Source},
    },
    store::{Event, Query as StoreQuery, Store},
};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrFilter, emoji_set_address};
use std::collections::{BTreeMap, BTreeSet};

#[path = "emoji_discovery_scope.rs"]
mod filters;
pub(crate) use filters::catalog_filter;
use filters::{DISCOVERY, SCOPED_LIMIT, scope, scoped_filters, used_sets};

pub(crate) fn catalog_mode(q: &Query) -> bool {
    q.source == Source::Emoji && q.filters.show.as_deref() == Some("emoji-sets")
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
    let mut wants: Vec<_> = scoped_filters(store, q)
        .into_iter()
        .map(|f| (f, q.clone()))
        .collect();
    if let Some(account) = q
        .account
        .as_deref()
        .filter(|p| lava89_protocol::is_pubkey(p))
    {
        wants.push((list_filter(account, 10030), q.clone()));
        if q.target.is_none()
            && matches!(
                scope(q),
                Scope::Recent | Scope::Following | Scope::UsedByFollowing
            )
        {
            wants.push((list_filter(account, 3), q.clone()));
            if scope(q) == Scope::Recent
                && let Some(list) = store.replaceable(account, 10030)
            {
                for reference in references(&list).into_iter().take(MAX_SETS) {
                    let mut query = q.clone();
                    query.filters.relay_hints = reference.relay.iter().cloned().collect();
                    wants.push((super::filter(&reference), query));
                }
            }
        }
    }
    if q.target.is_none() && scope(q) == Scope::UsedByFollowing {
        for reference in used_sets(store, q) {
            let mut query = q.clone();
            query.filters.relay_hints = reference.relay.iter().cloned().collect();
            wants.push((super::filter(&reference), query));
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
    if scope(q) == Scope::UsedByFollowing {
        for reference in used_sets(store, q) {
            if let Some(event) = store.addressed(&reference.address) {
                insert(event);
            }
        }
    } else {
        for filter in scoped_filters(store, q) {
            let authors = filter.authors.map(|a| a.into_iter().collect());
            for event in store.feed(&StoreQuery {
                kinds: vec![30030],
                authors,
                limit: filter.limit.unwrap_or(DISCOVERY as u64) as usize,
                ..Default::default()
            }) {
                insert(event);
            }
        }
    }
    if scope(q) == Scope::Recent
        && let Some(list) = q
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
    if scope(q) != Scope::Recent {
        events.truncate(SCOPED_LIMIT);
    }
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
                .filter(|address| super::reader_reference(store, &list.pubkey, address))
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
    if q.target.is_none()
        && matches!(scope(q), Scope::Following | Scope::UsedByFollowing)
        && let Some(account) = q.account.as_deref()
        && engine.store.replaceable_lease(account, 3).is_none()
        && !engine.network.list_loaded(&engine.store, account, 3)
    {
        return false;
    }
    let mut filters = scoped_filters(&engine.store, q);
    if q.target.is_none() && scope(q) == Scope::UsedByFollowing {
        filters.extend(used_sets(&engine.store, q).iter().map(super::filter));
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
