//! Recovery is charged to the same logical page and configured reader budget.
use super::{
    author_shards::{PlannedShard, Shard},
    *,
};
use crate::store::Store;

const FALLBACK_SLOTS: usize = 2;

impl Network {
    #[allow(clippy::too_many_arguments)]
    pub(super) fn following_recovery(
        &self,
        authors: &[String],
        primary: &BTreeMap<String, Vec<String>>,
        previous: Vec<&Request>,
        mut configured: Vec<&read_plan::Candidate>,
        mut uncovered: BTreeSet<String>,
        store: &Store,
        now: u64,
    ) -> BTreeMap<String, PlannedShard> {
        let mut fallback = BTreeMap::new();
        let mut debt = BTreeMap::new();
        uncovered.extend(first_page_misses(&previous, primary, store));
        for r in previous {
            let Some(shard) = &r.shard else { continue };
            if shard.fallback {
                // Keep repair ownership while the logical lineage is open. A
                // disconnected outbox can recover without discarding fallback history.
                uncovered.extend(
                    shard
                        .authors
                        .iter()
                        .filter(|a| authors.binary_search(a).is_ok())
                        .cloned(),
                );
            }
            if self.shard_stalled(r, now)
                || (!shard.fallback
                    && primary
                        .get(&r.relay)
                        .is_none_or(|next| next != &shard.authors))
            {
                for author in &shard.authors {
                    uncovered.insert(author.clone());
                    debt.entry(author.clone())
                        .and_modify(|until| *until = newer(*until, r.filter.until))
                        .or_insert(r.filter.until);
                }
            }
        }
        let mut covered = BTreeSet::new();
        let eligible = |url: &str, author: &String| {
            primary
                .get(url)
                .is_none_or(|keys| keys.binary_search(author).is_err())
        };
        for _ in 0..FALLBACK_SLOTS {
            let next = configured
                .iter()
                .enumerate()
                .filter_map(|(index, c)| {
                    let available = uncovered.iter().filter(|author| eligible(&c.url, author));
                    let count = available.clone().count();
                    (count > 0).then(|| {
                        let missing = available
                            .filter(|author| !covered.contains(*author))
                            .count();
                        let up = !self.shard_route_down(&c.url, now) && c.weight > 0;
                        (index, (up, missing, count, std::cmp::Reverse(index)))
                    })
                })
                .max_by_key(|(_, rank)| *rank);
            let Some((index, _)) = next else { break };
            let c = configured.remove(index);
            let subset: Vec<_> = uncovered
                .iter()
                .filter(|author| eligible(&c.url, author))
                .cloned()
                .collect();
            covered.extend(subset.iter().cloned());
            let repair_until = subset
                .iter()
                .filter_map(|author| debt.get(author).copied())
                .reduce(newer);
            fallback.insert(
                c.url.clone(),
                PlannedShard {
                    selector: Shard {
                        authors: subset,
                        fallback: true,
                    },
                    repair_until,
                },
            );
        }
        fallback
    }

    pub(super) fn shard_route_down(&self, url: &str, now: u64) -> bool {
        self.relays
            .get(url)
            .is_none_or(|peer| peer.cooldown_until > now || (!peer.online && peer.failures > 0))
    }

    pub(super) fn shard_stalled(&self, request: &Request, now: u64) -> bool {
        self.shard_route_down(&request.relay, now)
            || request.shard_frontier_stalled()
            || (!request.answered_page()
                && (request.complete
                    || now.saturating_sub(request.created_at) >= self.soft_first_event_bound()))
    }
}

pub(super) fn newer(a: Option<u64>, b: Option<u64>) -> Option<u64> {
    Some(a?.max(b?))
}

// A verified short initial page can show a missing author. A full page or
// cache cut has a quota/range outside the answer, so neither makes this claim.
fn first_page_misses(
    previous: &[&Request],
    primary: &BTreeMap<String, Vec<String>>,
    store: &Store,
) -> BTreeSet<String> {
    let mut misses = BTreeMap::<&String, usize>::new();
    for r in previous.iter().filter(|r| {
        r.page_filter.until.is_none()
            && r.cached_until.is_none()
            && r.answered_page()
            && r.received.len() < r.page_limit
    }) {
        let Some(shard) = r
            .shard
            .as_ref()
            .filter(|s| !s.fallback && primary.get(&r.relay) == Some(&s.authors))
        else {
            continue;
        };
        let seen: BTreeSet<_> = r
            .received
            .iter()
            .filter_map(|id| store.lease(id).map(|event| event.pubkey_hex()))
            .collect();
        for author in shard
            .authors
            .iter()
            .filter(|author| !seen.contains(*author))
        {
            *misses.entry(author).or_default() += 1;
        }
    }
    misses
        .into_iter()
        .filter(|(author, misses)| {
            primary
                .values()
                .filter(|group| group.binary_search(author).is_ok())
                .count()
                == *misses
        })
        .map(|(author, _)| author.clone())
        .collect()
}
