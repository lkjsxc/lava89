//! Cached heads ask for a fresh gap; a finite inclusive repair preserves unknown older data.
use super::*;
use crate::store::Store;
impl Network {
    #[allow(clippy::too_many_arguments)]
    pub(super) fn cached_boundary(
        &self,
        relay: &str,
        filter: &NostrFilter,
        members: &BTreeSet<String>,
        queries: &BTreeMap<String, &Query>,
        store: &Store,
        now: u64,
        shard: Option<&author_shards::Shard>,
    ) -> Option<u64> {
        if filter.until.is_some() || filter.ids.is_some() || filter.search.is_some() {
            return None;
        }
        if let Some(request) = self.requests.values().find(|r| {
            r.relay == relay && r.shard.as_ref() == shard && want_key::same(&r.page_filter, filter)
        }) {
            return request.cached_until;
        }
        let query = members
            .iter()
            .filter(|member| !member.starts_with('~'))
            .filter_map(|member| queries.get(member).copied())
            .find(|query| {
                matches!(
                    query.source,
                    Source::Global
                        | Source::Home
                        | Source::TheirHome
                        | Source::Profile
                        | Source::Hashtag
                        | Source::Notifications
                        | Source::Thread
                ) && want_key::same(filter, &crate::engine::query::filter(store, query))
            })?;
        // Cache membership is not a coverage proof. Exclude future timestamps and
        // always retain a separate older repair, including on a Worker restart.
        let mut boundary = None;
        let mut own_boundary = None;
        for event in crate::engine::query::events(store, query)
            .into_iter()
            .filter(|event| {
                event.created_at <= now / 1000 && lava89_protocol::matches_filter(event, filter)
            })
        {
            boundary = Some(boundary.map_or(event.created_at, |at: u64| at.max(event.created_at)));
            if shard.is_some_and(|shard| shard.authors.binary_search(&event.pubkey).is_ok()) {
                own_boundary =
                    Some(own_boundary.map_or(event.created_at, |at: u64| at.max(event.created_at)));
            }
        }
        match shard {
            None => boundary,
            // Healthy routed heads share the inclusive logical repair cursor.
            // A hedge opened later takes its cut from its own verified authors.
            Some(shard) if shard.fallback => own_boundary,
            Some(_) => own_boundary.and(boundary),
        }
    }
    pub(super) fn add_cache_repairs(
        &self,
        desired: &mut Desired,
        shards: &mut author_shards::Shards,
        queries: &BTreeMap<String, &Query>,
        store: &Store,
        now: u64,
    ) {
        let repairs: Vec<_> = desired
            .iter()
            .filter_map(|(key @ (relay, _), (filter, members))| {
                let shard = shards.get(key).map(|plan| &plan.selector);
                let boundary =
                    self.cached_boundary(relay, filter, members, queries, store, now, shard)?;
                // A held earlier answer for this source is the older evidence;
                // the head's lowered since closes the interval above it.
                if self
                    .answered
                    .covered_end(relay, filter, shard, boundary)
                    .is_some()
                {
                    return None;
                }
                let mut repair = filter.clone();
                repair.until = Some(boundary);
                let owners: BTreeSet<_> = members
                    .iter()
                    .filter(|member| !member.starts_with('~'))
                    .map(|member| format!("~repair:{member}"))
                    .collect();
                (!owners.is_empty()).then(|| repair_entry(relay, repair, owners, shard))
            })
            .collect();
        let gap_repairs: Vec<_> = desired
            .iter()
            .filter_map(|(key @ (relay, _), (filter, members))| {
                if !stats_relay::public_filter(filter)
                    || filter.ids.is_some()
                    || filter.search.is_some()
                {
                    return None;
                }
                let shard = shards.get(key).map(|plan| &plan.selector);
                let wire = shard.map(|shard| shard.apply(filter));
                let (at, id) = store.eviction_target(wire.as_ref().unwrap_or(filter))?;
                let owners: BTreeSet<_> = members
                    .iter()
                    .filter_map(|member| {
                        let owner =
                            crate::engine::time_window_relay::view_owner(member).unwrap_or(member);
                        queries
                            .contains_key(member)
                            .then(|| format!("~repair:{owner}"))
                    })
                    .collect();
                if owners.is_empty() || owners.iter().all(|member| member.starts_with("~repair:~"))
                {
                    return None;
                }
                let mut repair = filter.clone();
                repair.ids = Some(vec![id.to_owned()]);
                repair.since = Some(at);
                repair.until = Some(at);
                repair.limit = Some(1);
                Some(repair_entry(relay, repair, owners, shard))
            })
            .collect();
        for (key, filter, members, shard) in repairs.into_iter().chain(gap_repairs) {
            if let Some(selector) = shard {
                shards
                    .entry(key.clone())
                    .or_insert(author_shards::PlannedShard {
                        selector,
                        repair_until: None,
                    });
            }
            desired
                .entry(key)
                .or_insert_with(|| (filter, BTreeSet::new()))
                .1
                .extend(members);
        }
    }
}

type Repair = (
    (String, String),
    NostrFilter,
    BTreeSet<String>,
    Option<author_shards::Shard>,
);

fn repair_entry(
    relay: &str,
    filter: NostrFilter,
    owners: BTreeSet<String>,
    shard: Option<&author_shards::Shard>,
) -> Repair {
    let key = shard.map_or_else(|| want_key::key(&filter), |s| s.key(&filter));
    ((relay.to_owned(), key), filter, owners, shard.cloned())
}
