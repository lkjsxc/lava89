//! Verified NIP-65 read destinations. Twelve transient routes share the 64-socket budget.
use super::*;
use crate::store::Store;

pub(super) type RelayRoutes = std::rc::Rc<Vec<(String, bool, bool)>>;
/// One relay list is parsed and normalized once. The key is that verified event's ID,
/// so an entry never goes stale; the map is cleared at 8192 lists.
pub(super) type RouteCache = std::cell::RefCell<BTreeMap<[u8; 32], RelayRoutes>>;

/// The first 64 entries of an author's verified relay list, as strict relay URLs.
pub(super) fn relay_routes(store: &Store, cache: &RouteCache, author: &str) -> Option<RelayRoutes> {
    let id = *store.replaceable_lease(author, 10002)?.id();
    let mut routes = cache.borrow_mut();
    if let Some(known) = routes.get(&id) {
        return Some(known.clone());
    }
    let parsed: RelayRoutes = std::rc::Rc::new(
        store
            .relay_list(author)?
            .into_iter()
            .take(64)
            .filter_map(|(url, read, write)| {
                Some((crate::engine::settings::strict_relay(&url)?, read, write))
            })
            .collect(),
    );
    if routes.len() >= 8192 {
        routes.clear();
    }
    routes.insert(id, parsed.clone());
    Some(parsed)
}

fn advertised(
    f: &NostrFilter,
    q: &Query,
    store: &Store,
    cache: &RouteCache,
) -> BTreeMap<String, BTreeSet<String>> {
    let mut routes: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    // Profile All names a person and no kinds; it still reads that person's write relays.
    let unrouted = match &f.kinds {
        None => q.source != Source::Profile || f.authors.is_none(),
        Some(ks) => ks.iter().any(|k| matches!(k, 4 | 1059 | 10002 | 10050)),
    };
    if q.source == Source::Relay || crate::engine::emoji::is_prefetch(q) || unrouted {
        return routes;
    }
    let inbox = f.tags.contains_key("e") || f.tags.contains_key("p");
    let people: Vec<_> = if inbox {
        q.account.iter().collect()
    } else {
        f.authors.iter().flatten().take(6000).collect()
    };
    for author in people {
        let Some(list) = relay_routes(store, cache, author) else {
            continue;
        };
        for (url, read, write) in list.iter() {
            if !(if inbox { *read } else { *write }) {
                continue;
            }
            if routes.len() >= 256 && !routes.contains_key(url) {
                continue;
            }
            routes
                .entry(url.clone())
                .or_default()
                .insert(author.clone());
        }
    }
    routes
}

impl Network {
    pub(in crate::engine) fn advertised_read_allowed(&self, url: &str) -> bool {
        // Explicit denials survive eviction/reinsertion of remembered transport data.
        self.configured_reads
            .get(url)
            .is_none_or(|read| *read && self.known.get(url).is_none_or(|usage| usage.read))
    }
    pub(super) fn admit_outboxes(
        &mut self,
        wants: &[(String, NostrFilter, Query)],
        store: &Store,
        now: u64,
    ) {
        let mut needed: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for (_, filter, query) in wants.iter().filter(|(sub, _, query)| {
            !sub.starts_with('~')
                || sub.starts_with(crate::engine::wants::PROFILE_ADDRESS_OWNER)
                || crate::engine::time_window_relay::is_owner(sub)
                || crate::engine::discovery::notification_watch(sub, query)
        }) {
            for (url, authors) in advertised(filter, query, store, &self.route_cache) {
                if needed.len() < 256 || needed.contains_key(&url) {
                    needed.entry(url).or_default().extend(authors);
                }
            }
        }
        let candidates: Vec<_> = needed
            .into_iter()
            .filter(|(url, _)| self.advertised_read_allowed(url))
            .map(|(url, authors)| read_plan::Candidate {
                weight: self.relays.get(&url).map_or(600, |r| r.quality_weight(now)),
                url,
                authors,
            })
            .collect();
        self.read_outboxes = read_plan::select(&candidates, 12).into_iter().collect();
        for url in self.read_outboxes.clone() {
            self.admit_reader(&url, now);
        }
    }

    pub(super) fn read_candidates(
        &self,
        f: &NostrFilter,
        q: &Query,
        store: &Store,
        now: u64,
    ) -> Vec<read_plan::Candidate> {
        let advertised = advertised(f, q, store, &self.route_cache);
        let mut urls = self.relay_order.clone();
        urls.extend(
            advertised
                .keys()
                .filter(|url| self.read_outboxes.contains(*url))
                .cloned(),
        );
        let mut seen = BTreeSet::new();
        urls.into_iter()
            .filter(|url| seen.insert(url.clone()))
            .filter_map(|url| {
                let relay = self.relays.get(&url).filter(|r| !r.publish_only)?;
                let usage = self.known.get(&url);
                let configured = usage.is_some_and(|usage| match q.source {
                    Source::Search => usage.search,
                    Source::Channels => usage.read || usage.search,
                    _ => usage.read,
                }) && self.relay_order.contains(&url);
                let permitted = advertised.contains_key(&url)
                    && self.read_outboxes.contains(&url)
                    && self.advertised_read_allowed(&url);
                if !configured && !permitted {
                    return None;
                }
                // Configured routes can also be advertised; their role is query-scoped.
                let authors = advertised.get(&url).cloned().unwrap_or_default();
                Some(read_plan::Candidate {
                    url,
                    weight: relay.quality_weight(now),
                    authors,
                })
            })
            .collect()
    }
    pub(super) fn preserve_new_outbox(
        &self,
        f: &NostrFilter,
        candidates: &[read_plan::Candidate],
        routes: &mut Vec<String>,
    ) {
        // A newly discovered outbox may join an in-flight configured page without
        // discarding either route's cursor or waiting for its EOSE.
        if f.until.is_none()
            && routes.len() < 3
            && !routes.iter().any(|url| {
                candidates
                    .iter()
                    .any(|c| &c.url == url && !c.authors.is_empty())
            })
            && let Some(outbox) = candidates
                .iter()
                .filter(|c| !c.authors.is_empty() && c.weight > 0)
                .max_by_key(|c| c.weight)
            && !routes.contains(&outbox.url)
        {
            routes.push(outbox.url.clone());
        }
    }
}
