//! Convert visible wants to shared per-relay request identities.
use super::*;
use crate::{engine::settings::PrivateLists, store::Store};

type PrimaryReads = BTreeMap<(String, String), Option<&'static str>>;

impl Network {
    pub(super) fn desired_routes<'a>(
        &mut self,
        wants: &'a [(String, NostrFilter, Query)],
        store: &Store,
        private: &PrivateLists,
        weights: &mut crate::engine::weights::PlanWeights<'a>,
        now: u64,
    ) -> (Desired, PrimaryReads, author_shards::Shards) {
        let mut desired = Desired::new();
        let mut primary_reads = BTreeMap::new();
        let mut shards = author_shards::Shards::new();
        for (_, _, q) in wants.iter().filter(|(sub, _, q)| {
            (!sub.starts_with('~') || sub.starts_with("~emoji-edit:")) && q.source == Source::Relay
        }) {
            if let Some(url) = &q.target {
                self.admit_reader(url, now);
            }
        }
        for (sub, f, q) in wants {
            let time_owner =
                crate::engine::time_window_relay::is_owner(sub).then_some(sub.as_str());
            let custom = crate::engine::custom_feed::runtime::specific_routes(q, f);
            if !custom && time_owner.is_none() && !sub.starts_with('~') {
                let plan = self.following_shards(f, q, store, private, now);
                if !plan.is_empty() {
                    for (relay, shard) in plan {
                        let key = (relay, shard.selector.key(f));
                        let role = if shard.selector.fallback {
                            "fallback"
                        } else {
                            "primary"
                        };
                        primary_reads.insert(key.clone(), Some(role));
                        shards.insert(key.clone(), shard);
                        desired
                            .entry(key)
                            .or_insert_with(|| (f.clone(), BTreeSet::new()))
                            .1
                            .insert(sub.clone());
                    }
                    continue;
                }
            }
            let warm_emoji = crate::engine::emoji::is_prefetch(q);
            let selected = if custom {
                let routes = crate::engine::custom_feed::runtime::admit_routes(self, q, f, now);
                read_plan::ReadRoutes::specific(routes)
            } else if q.source == Source::Relay {
                read_plan::ReadRoutes {
                    routes: q
                        .target
                        .iter()
                        .filter(|r| self.has_reader(r))
                        .cloned()
                        .collect(),
                    primary: BTreeSet::new(),
                    changed_role: None,
                }
            } else if warm_emoji {
                let route = self
                    .read_candidates(f, q, store, now)
                    .into_iter()
                    .filter(|candidate| self.relays[&candidate.url].online && candidate.weight > 0)
                    .max_by_key(|candidate| candidate.weight)
                    .map(|candidate| candidate.url);
                read_plan::ReadRoutes::specific(route.into_iter().collect())
            } else {
                self.read_route_plan(
                    f,
                    q,
                    store,
                    weights,
                    now,
                    time_owner,
                    self.focused_sub.as_deref() == Some(progress::view_owner(sub)),
                )
            };
            let mut routes = selected.routes;
            if !custom && !warm_emoji {
                routes.extend(self.pending_page_routes(sub, f, q));
            }
            routes.extend(
                q.filters
                    .relay_hints
                    .iter()
                    .filter(|u| self.has_reader(u))
                    .cloned(),
            );
            routes.sort();
            routes.dedup();
            for r in routes {
                let primary = selected.primary.contains(&r);
                let role = selected
                    .changed_role
                    .as_ref()
                    .filter(|(_, target)| target == &r)
                    .map(|(role, _)| *role);
                let key = (
                    r,
                    time_owner.map_or_else(|| want_key::key(f), |owner| owner.to_owned()),
                );
                if primary {
                    let selected_role = primary_reads.entry(key.clone()).or_insert(None);
                    *selected_role = selected_role.or(role);
                }
                desired
                    .entry(key)
                    .or_insert((f.clone(), BTreeSet::new()))
                    .1
                    .insert(sub.clone());
            }
        }
        (desired, primary_reads, shards)
    }
}
