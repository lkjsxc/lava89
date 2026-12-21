//! Build shared logical wants before scheduling physical envelopes.
use super::*;
impl Network {
    pub fn plan_with_lists(
        &mut self,
        wants: Vec<(String, NostrFilter, Query)>,
        store: &crate::store::Store,
        private: &crate::engine::settings::PrivateLists,
        now: u64,
    ) {
        let mut weights = crate::engine::weights::PlanWeights::new(store, private);
        self.plan_weighted(wants, &mut weights, now);
    }

    pub(in crate::engine) fn plan_weighted(
        &mut self,
        wants: Vec<(String, NostrFilter, Query)>,
        weights: &mut crate::engine::weights::PlanWeights<'_>,
        now: u64,
    ) {
        let store = weights.store;
        let private = weights.private;
        self.remember_reference_results(store, now);
        // Capture first: expiry and this plan's replacements drop answered
        // requests, and an answer not captured before that is lost.
        self.capture_answered(now);
        self.expire_coverage(now);
        self.validate_answered(store);
        self.custom_readers.clear();
        let wants = want_key::gaps(wants, store);
        self.admit_outboxes(&wants, store, now);
        self.reported
            .retain(|sub, _| wants.iter().any(|(id, _, _)| id == sub));
        self.observe_read_starts(&wants, now);
        let live_lists = lists::views(&wants);
        let refresh_profiles: BTreeSet<_> = wants
            .iter()
            .filter(|(_, f, q)| {
                q.source == Source::People
                    && f.kinds.as_deref() == Some(&[0])
                    && !crate::engine::hydration::implicit_people(q)
            })
            .map(|(sub, _, _)| sub.clone())
            .collect();
        let queries = wants.iter().map(|(sub, _, q)| (sub.clone(), q)).collect();
        let (mut desired, mut primary_reads, mut shards) =
            self.desired_routes(&wants, store, private, weights, now);
        self.add_cache_repairs(&mut desired, &mut shards, &queries, store, now);
        self.stabilize_profiles(&mut desired, &live_lists);
        let mut retained = BTreeSet::new();
        // Requests by relay and logical filter, so matching each desired route to the request
        // already serving it costs one lookup, not a comparison with every open request.
        // This index is only looked up, never traversed. Canonical structural
        // identity avoids encoding the same logical filters as wire JSON.
        let mut serving: BTreeMap<(String, NostrFilter), Vec<String>> = BTreeMap::new();
        for (id, r) in &self.requests {
            serving
                .entry((
                    r.relay.clone(),
                    crate::engine::filter_identity::canonical(r.page_filter.clone()),
                ))
                .or_default()
                .push(id.clone());
        }
        for ((relay, key), (filter, members)) in desired {
            let key = (relay.clone(), key);
            let primary = primary_reads.remove(&key);
            let planned = shards.remove(&key);
            let shard = planned.as_ref().map(|plan| &plan.selector);
            let read_slot = primary.is_some();
            let role = primary.flatten();
            let time_owner = members
                .iter()
                .find(|m| crate::engine::time_window_relay::is_owner(m));
            let list_watch = lists::watch(&filter, &members, &live_lists);
            let live = (filter_live(&filter) && filter.kinds.as_deref() != Some(&[10002]))
                || members.contains("~account-discovery")
                || list_watch;
            let union_safe =
                shard.is_none() && union::allowed(&filter, &members, &queries, store, private);
            let filter_key = crate::engine::filter_identity::canonical(filter.clone());
            let serving_key = (relay.clone(), filter_key);
            // The first match in request order, as a scan of all requests would find.
            let existing = serving
                .get(&serving_key)
                .into_iter()
                .flatten()
                .filter(|id| {
                    self.requests.get(*id).is_some_and(|r| {
                        r.relay == relay
                            && r.shard.as_ref() == shard
                            && r.owns_time(time_owner.map(String::as_str))
                            && want_key::same(&r.page_filter, &filter)
                    })
                })
                .min()
                .cloned();
            if let Some(id) = existing
                && let Some(r) = self.requests.get_mut(&id)
            {
                let close = r.watch_list(live, now);
                r.list_watch = list_watch;
                r.union_safe = union_safe;
                let relay = r.relay.clone();
                let wire = r.wire_id.clone();
                r.refresh_metadata(now);
                r.refresh_profile(&members, &refresh_profiles, now);
                r.live |= members.contains("~account-discovery");
                r.members = members;
                let promoted = read_slot && !r.read_slot;
                r.read_slot = read_slot;
                retained.insert(id.clone());
                if let Some(role) = role.filter(|_| promoted) {
                    r.role = role;
                }
                if close {
                    self.close_group(&relay, &wire);
                }
            } else {
                let emoji_edit = members
                    .iter()
                    .any(|owner| owner.starts_with("~emoji-edit:"));
                let (mut wire_filter, exhausted, pending) = if time_owner.is_some() || emoji_edit {
                    (filter.clone(), false, None)
                } else {
                    self.page_request(&relay, &filter, &members, shard)
                };
                if let Some(upper) = planned.as_ref().and_then(|plan| plan.repair_until)
                    && pending.is_none()
                    && !exhausted
                    && filter.until.is_some()
                    && !self.requests.values().any(|r| {
                        r.relay == relay
                            && r.shard.as_ref() == shard
                            && self.preceding_page(r, &filter)
                    })
                {
                    wire_filter.until = shard_recovery::newer(wire_filter.until, upper);
                }
                if let Some(id) = pending.as_ref() {
                    let previous = &self.requests[id];
                    let still_wanted = wants.iter().any(|(sub, f, _)| {
                        previous.members.contains(sub) && want_key::same(f, &previous.page_filter)
                    });
                    if !still_wanted && let Some(r) = self.requests.get_mut(id) {
                        serving.entry(serving_key).or_default().push(id.clone());
                        r.page_filter = filter;
                        r.members = members;
                        r.read_slot = read_slot;
                        r.live = live;
                        if r.retryable_page_timeout() {
                            r.complete = false;
                        }
                        retained.insert(id.clone());
                        continue;
                    }
                }
                self.next += 1;
                let id = format!("e{}", self.next);
                retained.insert(id.clone());
                let ready_at = if list_watch || !members.is_disjoint(&refresh_profiles) {
                    now
                } else {
                    self.hydration_ready(&filter, &members, now)
                };
                let previous = pending.as_ref().and_then(|id| self.requests.get(id));
                let cached_until = previous.and_then(|r| r.cached_until).or_else(|| {
                    self.cached_boundary(&relay, &filter, &members, &queries, store, now, shard)
                });
                let cached_until = cached_until.filter(|_| !emoji_edit);
                if let Some(boundary) = cached_until {
                    // A held answer from an earlier session already covers up to its
                    // end; the head re-reads only what arrived after it.
                    let start = self
                        .answered
                        .covered_end(&relay, &filter, shard, boundary)
                        .map_or(boundary.saturating_sub(2), |end| {
                            end.saturating_sub(1).min(boundary.saturating_sub(2))
                        });
                    wire_filter.since = Some(start.max(wire_filter.since.unwrap_or(0)));
                }
                if let Some(since) = self.merge_since.remove(&key) {
                    // Merged answered buckets: each covered its targets up to here.
                    wire_filter.since = Some(since.max(wire_filter.since.unwrap_or(0)));
                }
                if let Some(since) =
                    crate::engine::discovery::newer_than_held(store, &filter, &members)
                {
                    wire_filter.since = Some(since.max(wire_filter.since.unwrap_or(0)));
                }
                serving.entry(serving_key).or_default().push(id.clone());
                self.requests.insert(
                    id.clone(),
                    Request {
                        relay,
                        wire_id: id.clone(),
                        time_pages: time_owner.map(|owner| time_window::TimePages::new(owner)),
                        priority: 4,
                        purpose: "prefetch",
                        weight: 1,
                        filter: wire_filter,
                        page_filter: filter.clone(),
                        shard: shard.cloned(),
                        cached_until,
                        members,
                        role: role.unwrap_or("primary"),
                        read_slot,
                        auth_failure: None,
                        verification_retry: previous.is_some_and(|r| r.verification_retry),
                        sent: false,
                        eose: exhausted,
                        page_eose: exhausted,
                        page_answered_at: exhausted.then_some(now),
                        deadline: previous.map_or(u64::MAX, |r| r.deadline),
                        initial_deadline: previous.map_or(u64::MAX, |r| r.initial_deadline),
                        last_event: None,
                        sent_at: 0,
                        first_attempt: false,
                        fair_until: 0,
                        created_at: previous.map_or(now, |r| r.created_at),
                        first_event_at: previous.and_then(|r| r.first_event_at),
                        last_rx: now,
                        complete: exhausted
                            || previous.is_some_and(|r| r.complete && !r.retryable_page_timeout()),
                        live,
                        union_safe,
                        list_watch,
                        asked: previous.is_some_and(|r| r.asked),
                        ready_at: previous.map_or(ready_at, |r| r.ready_at),
                        received: previous
                            .map_or_else(PageFrontier::default, |r| r.received.clone()),
                        page_limit: previous.map_or(200, |r| r.page_limit),
                        oldest: previous.and_then(|r| r.oldest),
                        retry_delay: previous.map_or(1000, |r| r.retry_delay),
                        rotate_at: previous.map_or(0, |r| r.rotate_at),
                        live_answered_at: previous.and_then(|r| r.live_answered_at),
                        wire_rows: previous.is_some_and(|r| r.wire_rows),
                    },
                );
            }
        }
        self.merge_since.clear();
        self.release_obsolete(&wants, &retained, now);
        self.bound_coverage();
        self.request_policy(&queries, store, weights);
        self.read_wakeup(now);
        self.tick_with_store(now, Some(store));
    }
}
