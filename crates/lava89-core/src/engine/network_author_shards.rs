//! Opt-in routing for public Following timelines. Each selector stays attached to
//! its own request and wire generation, including when the union's cursor moves.
pub(super) use super::request::{PlannedShard, Shard, Shards};
use super::*;
use crate::{engine::settings::PrivateLists, store::Store};

const OUTBOX_SLOTS: usize = 6;
const DAY_MS: u64 = 86_400_000;

impl Network {
    pub(in crate::engine) fn sharded_page(&self, logical: &NostrFilter) -> bool {
        cfg!(feature = "following-shards")
            && self
                .requests
                .values()
                .any(|r| r.shard.is_some() && want_key::same(&r.page_filter, logical))
    }

    pub(super) fn following_shards(
        &self,
        filter: &NostrFilter,
        query: &Query,
        store: &Store,
        private: &PrivateLists,
        now: u64,
    ) -> Vec<(String, PlannedShard)> {
        if filter.ids.is_some()
            || filter.search.is_some()
            || !filter.tags.is_empty()
            || !filter.kinds.as_ref().is_some_and(|kinds| {
                *kinds == [30023]
                    || *kinds == crate::kinds::feed_kinds(crate::kinds::Feed::Timeline)
            })
            || !crate::engine::public_reads::following(store, private, query)
        {
            return Vec::new();
        }
        let Some(authors) = filter
            .authors
            .as_ref()
            .filter(|a| (2..=6000).contains(&a.len()))
        else {
            return Vec::new();
        };
        let candidates = self.read_candidates(filter, query, store, now);
        let previous: Vec<_> = self
            .requests
            .values()
            .filter(|r| {
                r.shard.is_some()
                    && (want_key::same(&r.page_filter, filter) || self.preceding_page(r, filter))
            })
            .collect();
        let configured: Vec<_> = candidates
            .iter()
            .filter(|c| {
                self.relay_order.contains(&c.url)
                    && self.known.get(&c.url).is_some_and(|usage| usage.read)
            })
            .collect();
        if configured.is_empty() {
            return Vec::new();
        }

        // Preserve existing route choices while signed evidence still permits them.
        let mut ranked = BTreeSet::new();
        let mut selected = Vec::new();
        for url in previous
            .iter()
            .filter(|r| r.shard.as_ref().is_some_and(|s| !s.fallback))
            .map(|r| r.relay.clone())
            .chain(read_plan::select(&candidates, OUTBOX_SLOTS))
        {
            if candidates
                .iter()
                .any(|candidate| candidate.url == url && !candidate.authors.is_empty())
                && ranked.insert(url.clone())
            {
                selected.push(url);
            }
            if selected.len() == OUTBOX_SLOTS {
                break;
            }
        }
        let mut primary = BTreeMap::<String, Vec<String>>::new();
        let mut uncovered = BTreeSet::new();
        let mut try_alternate = previous.is_empty();
        for author in authors {
            let mut routes: Vec<_> = selected
                .iter()
                .filter_map(|url| {
                    candidates
                        .iter()
                        .find(|c| &c.url == url && c.authors.contains(author))
                })
                .collect();
            if routes.len() > 2 {
                let observed = store.recent_author_relays(
                    author,
                    filter.kinds.as_deref().unwrap_or_default(),
                    now / 1000,
                );
                routes.sort_by_key(|c| {
                    let assigned = previous.iter().any(|r| {
                        r.relay == c.url
                            && r.shard.as_ref().is_some_and(|shard| {
                                !shard.fallback && shard.authors.binary_search(author).is_ok()
                            })
                    });
                    (!assigned, !observed.contains(c.url.as_str()), &c.url)
                });
                if try_alternate {
                    // One author uses its existing second slot to try another signed
                    // route. Rotate by date independently of past request yield.
                    let mut alternates: Vec<_> = (1..routes.len()).collect();
                    alternates.sort_by_key(|&at| &routes[at].url);
                    let slot = (now / DAY_MS % alternates.len() as u64) as usize;
                    routes.swap(1, alternates[slot]);
                    try_alternate = false;
                }
            }
            if routes.is_empty() || routes.iter().all(|c| self.shard_route_down(&c.url, now)) {
                uncovered.insert(author.clone());
            }
            for c in routes.into_iter().take(2) {
                primary
                    .entry(c.url.clone())
                    .or_default()
                    .push(author.clone());
            }
        }

        if previous.is_empty()
            && (primary.is_empty()
                || (uncovered.is_empty() && primary.values().all(|subset| subset == authors)))
        {
            return Vec::new();
        }

        let fallback = self.following_recovery(
            authors, &primary, previous, configured, uncovered, store, now,
        );
        primary
            .into_iter()
            .map(|(url, authors)| {
                (
                    url,
                    PlannedShard {
                        selector: Shard {
                            authors,
                            fallback: false,
                        },
                        repair_until: None,
                    },
                )
            })
            .chain(fallback)
            .collect()
    }
}
