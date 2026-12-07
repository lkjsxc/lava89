//! Bound hydration to visible rows and share the resulting request filters.
use super::{Engine, protocol::Source};
#[path = "wants_filters.rs"]
mod filters;
use filters::requests;
#[cfg(all(test, feature = "following-shards"))]
#[path = "wants_following_test.rs"]
mod following_tests;
const BACKGROUND_REPLAN_MS: u64 = 2000;
pub(super) const PROFILE_ADDRESS_OWNER: &str = "~profile-address:";
/// Spacing of plans nobody is waiting on (see `set_background`).
#[derive(Clone, Copy, Default)]
pub(super) struct Pace {
    background: bool,
    pub(super) due: bool,
    last: u64,
}
impl Engine {
    pub(super) fn replan(&mut self, now: u64) {
        if self.network.optimizer.hidden && !self.views.is_empty() {
            self.network.hidden_views_since.get_or_insert(now);
        } else {
            self.network.hidden_views_since = None;
        }
        self.pace = Pace {
            due: false,
            last: now,
            ..self.pace
        };
        let mut wants = self.publication_wants(now);
        wants.extend(self.cache_reference_wants());
        wants.extend(self.dm_wants.clone());
        wants.extend(self.zap_wants());
        let hydration_at = wants.len();
        let mut following = super::hydration::FollowingAuthors::new();
        wants.extend(self.nearby_wants());
        wants.extend(self.discovery_wants());
        wants.extend(self.notification_wants());
        wants.extend(self.channel_action_wants());
        wants.extend(self.client_info_wants());
        wants.extend(self.emoji_history_wants());
        wants.extend(self.activity_wants());
        wants.extend(self.emoji_edit_wants());
        let mut policies = super::weights::PlanWeights::new(&self.store, &self.private_lists);
        for (sub, v) in self.views.iter_mut().filter(|(_, v)| v.visible) {
            v.dirty |= v.time_window.is_some();
            if matches!(v.query.source, Source::Relays | Source::Diagnostics) {
                continue;
            }
            if v.query.source == Source::Emoji {
                wants.extend(
                    super::emoji::wants(&self.store, &v.query)
                        .into_iter()
                        .map(|(filter, query)| (sub.clone(), filter, query)),
                );
                continue;
            }
            if v.query.source == Source::CustomFeeds {
                if v.query.account.is_some() || v.query.target.is_some() {
                    wants.push((
                        sub.clone(),
                        super::custom_feed::catalog::filter(&v.query),
                        v.query.clone(),
                    ));
                }
                continue;
            }
            if v.query.source == Source::Custom {
                wants.extend(
                    super::custom_feed::runtime::wants(&self.store, v)
                        .into_iter()
                        .map(|(filter, query)| (sub.clone(), filter, query)),
                );
            }
            // A changed follow list invalidates the old author's historical cursor.
            if super::query::followed_articles(&v.query)
                && v.history.as_ref().is_some_and(|page| {
                    page.authors != super::query::filter(&self.store, &v.query).authors
                })
            {
                v.history = None;
                v.history_horizon = None;
                v.history_scope = None;
            }
            wants.extend(super::time_window_relay::intents(&self.store, sub, v));
            let demand = requests(
                &self.store,
                &self.network,
                v,
                self.signed_out_global_filter,
                &self.private_lists,
                &mut policies,
                now,
            );
            if let Some(authors) = demand.following_authors {
                following.insert(sub.clone(), authors);
            }
            for (coordinate, relay_hints) in demand.addresses {
                let q = super::Query {
                    source: Source::Thread,
                    target: Some(coordinate.to_string()),
                    account: v.query.account.clone(),
                    filters: super::protocol::Filters {
                        relay_hints,
                        ..Default::default()
                    },
                };
                // Keep the single-author kind-0 result available for card settlement.
                let owner = if coordinate.kind == 0 {
                    format!("{PROFILE_ADDRESS_OWNER}{sub}")
                } else {
                    sub.clone()
                };
                wants.push((owner, super::thread::address_filter(coordinate), q));
            }
            for f in demand.filters {
                let mut q = v.query.clone();
                if matches!(q.source, Source::Channels | Source::Channel) {
                    let ids = q
                        .target
                        .clone()
                        .into_iter()
                        .chain(super::channels::joined(&self.store, q.account.as_deref()));
                    for id in ids {
                        q.filters
                            .relay_hints
                            .extend(super::channels::relays(&self.store, &id));
                    }
                    q.filters.relay_hints.sort();
                    q.filters.relay_hints.dedup();
                    q.filters.relay_hints.truncate(8);
                }
                if q.source == Source::Pins && f.ids.is_some() {
                    q.filters
                        .relay_hints
                        .extend(super::pins::relays(&self.store, q.target.as_deref()));
                    q.filters.relay_hints.sort();
                    q.filters.relay_hints.dedup();
                    q.filters.relay_hints.truncate(8);
                }
                let owner = if f.kinds.as_deref() == Some(&[5])
                    || (q.source != Source::Thread
                        && f.tags.contains_key("e")
                        && f.kinds
                            .as_ref()
                            .is_some_and(|ks| ks.contains(&7) && ks.contains(&9735)))
                {
                    format!("~prefetch:{sub}")
                } else {
                    sub.clone()
                };
                wants.push((owner, f, q));
            }
        }
        let outboxes = self.outbox_wants(now, &following);
        let profiles = self.profile_wants(now, following, &mut policies);
        wants.splice(
            hydration_at..hydration_at,
            profiles.into_iter().chain(outboxes),
        );
        if let Some(evidence) = self.plan_local_read_evidence() {
            self.local_reads
                .plan(&mut wants, &self.store, &self.private_lists, evidence, now);
        }
        let mut urls = self.network.relay_order.clone();
        for (_, _, q) in &wants {
            urls.extend(q.filters.relay_hints.iter().cloned());
        }
        let mut unique = std::collections::BTreeSet::new();
        urls.retain(|url| unique.insert(url.clone()));
        // Compare what configuration would admit: normalized, unique, the first 24. A hint
        // spelled differently, or past that bound, must not reconfigure on every plan,
        // which drops the outbox readers and asks each relay for its information again.
        let mut admitted = std::collections::BTreeSet::new();
        let missing = urls
            .iter()
            .filter_map(|url| lava89_protocol::normalize_relay_url(url))
            .filter(|url| admitted.insert(url.clone()))
            .take(24)
            .any(|url| !self.network.relays.contains_key(&url));
        if missing {
            let order = self.network.relay_order.clone();
            let known = self
                .network
                .known
                .keys()
                .cloned()
                .collect::<std::collections::BTreeSet<_>>();
            self.network.configure_hints(urls, now);
            for (url, r) in &mut self.network.known {
                if !known.contains(url) {
                    r.read = false;
                    r.write = false;
                    r.search = false;
                }
            }
            self.network.relay_order = order;
        }
        self.network.plan_weighted(wants, &mut policies, now);
        self.refresh_history_horizons();
    }

    /// The host reports whether a reader's command arrived recently. Without one, plans
    /// that only timers, relay answers or new events ask for are at least
    /// BACKGROUND_REPLAN_MS apart; a command still plans at once.
    pub fn set_background(&mut self, background: bool) {
        self.pace.background = background;
    }

    /// Relay answers gathered since the last turn and this turn's new events share one
    /// plan. Returns whether a relay answered.
    pub(super) fn plan_answers(&mut self, now: u64, revision: u64) -> bool {
        let answered = std::mem::take(&mut self.network.profiles_changed);
        self.pace.due |=
            self.reconcile_local_reads(now) || self.store.revision() != revision || answered;
        self.plan_when_due(now);
        answered
    }

    /// Only a change the network tick itself made needs a second plan in one turn.
    /// A post's delivery never waits for the background pace.
    pub(super) fn plan_changes(&mut self, now: u64) -> bool {
        let delivery_changed = self.network.update_note_connection_phases(now)
            || self.network.publications.len() != self.pending_publications;
        self.pending_publications = self.network.publications.len();
        let changed = std::mem::take(&mut self.network.profiles_changed) || delivery_changed;
        self.pace.due |= changed;
        if delivery_changed {
            self.replan(now);
        } else {
            self.plan_when_due(now);
        }
        changed
    }

    fn plan_when_due(&mut self, now: u64) {
        let rested = now.saturating_sub(self.pace.last) >= BACKGROUND_REPLAN_MS;
        if self.pace.due && (!self.pace.background || rested) {
            self.replan(now);
        }
    }
}
