use super::*;
#[path = "network_tick_rules.rs"]
mod rules;
use rules::*;
pub(super) use rules::{counts_filter, filter_live};
impl Network {
    pub fn tick_with_store(&mut self, now: u64, store: Option<&crate::store::Store>) {
        self.now = now;
        self.observe_link(now);
        self.recover_silent_writes(now);
        self.expire_publish_routes(now);
        self.wake_reads(now);
        self.auth_tick(now);
        self.drive_connections(now);
        self.send_pending(now);
        self.close_silent_wires(now);
        self.dispatch_reads(now, store);
        self.settle(now);
        if self.care.is_some() && !store.is_some_and(|s| s.pressure_admission_paused()) {
            self.schedule_care(now);
        }
    }

    fn ready_to_send(&self, r: &Request, now: u64) -> bool {
        if r.sent
            || r.complete
            || r.eose
            || now < r.ready_at
            || (r.verification_retry && self.verifying)
        {
            return false;
        }
        let Some(relay) = self.relays.get(&r.relay) else {
            return false;
        };
        if !relay.online || now < relay.cooldown_until {
            return false;
        }
        // Test current ownership at dispatch. Joining a watch for a visible
        // read or edit must immediately bypass the background replay delay.
        if now < relay.discovery_after
            && r.page_eose
            && !r.verification_retry
            && r.members.len() == 1
            && r.members.contains("~account-discovery")
        {
            return false;
        }
        now >= relay.next_req_at || r.purpose == "library" || visible_profile(r)
    }

    fn dispatch_reads(&mut self, now: u64, store: Option<&crate::store::Store>) {
        // Quiet turns and verification slices commonly have no work to rank.
        if !self.requests.values().any(|r| self.ready_to_send(r, now)) {
            return;
        }
        let mut counts = self.delivery_check_counts();
        let mut wires = BTreeSet::new();
        for r in self
            .requests
            .values()
            .filter(|r| r.sent && !self.standing(r))
        {
            if !wires.insert((&r.relay, &r.wire_id)) {
                continue;
            }
            *counts.entry(r.relay.clone()).or_default() += 1;
        }
        let mut ids: Vec<_> = self.requests.keys().cloned().collect();
        // Ranking is a snapshot before dispatch mutates requests. Evaluate each
        // request key once, preserving the full tuple (including the ID tie-break).
        ids.sort_by_cached_key(|id| {
            let r = &self.requests[id];
            (
                std::cmp::Reverse(self.owed_wait(r, now)),
                r.priority
                    + if r.page_eose && (r.purpose == "own" || notification_watch(r)) {
                        3
                    } else {
                        0
                    },
                // Within the visible lane, finish the feed/control heads first.
                r.priority == 1 && r.purpose == "hydration",
                counts_filter(&r.filter),
                std::cmp::Reverse(self.fetch_weight(r, now)),
                id.clone(),
            )
        });
        for id in ids {
            let r = &self.requests[&id];
            if !self.ready_to_send(r, now) {
                continue;
            }
            // App count buckets wait for the view's initial reads. A direct
            // library filter has no parent view and would wait on itself.
            if r.purpose != "library"
                && (counts_filter(&r.filter) || r.filter.kinds.as_deref() == Some(&[5]))
                && self.requests.values().any(|q| {
                    q.relay == r.relay
                        && q.priority <= 1
                        && !q.page_eose
                        && !q.complete
                        && now < q.initial_deadline
                        && q.shares_view(r)
                })
            {
                continue;
            }
            let max = self.relays[&r.relay].slot_cap(now);
            let count = counts.entry(r.relay.clone()).or_default();
            // If already above a learned cap, a replacement still exceeds it.
            if max == 0 || *count > max {
                continue;
            }
            if *count == max {
                // Notification heads include kind 42 and can trade a full slot
                // every second. Rest a recent background replay only while
                // another saved watch holds a slot. A lone watch can still
                // reclaim its slot from account discovery as usual.
                if r.page_eose
                    && !r.verification_retry
                    && now.saturating_sub(r.sent_at) < EVICTION_REST_MS
                    && notification_watch(r)
                    && self
                        .requests
                        .values()
                        .any(|q| q.sent && q.relay == r.relay && has_notification_watch(q))
                {
                    continue;
                }
                // A rotated-out list watch rests up to ROTATION_REST_MS, longer than an edit waits on its read.
                if r.page_eose && now < r.rotate_at && !edit_read(r) {
                    continue;
                }
                let focused_page = r.priority == 0 && !r.page_eose;
                // A count refusal rests the accepted live set. An owed page
                // still gets the next free slot without probing or rotating it.
                let owed = self.owed_wait(r, now) != 0
                    && max == self.relays[&r.relay].max_reqs.clamp(1, 8);
                let stall_grace = focused_page.then(|| self.soft_first_event_bound());
                if visible_profile(r) || !counts_filter(&r.filter) || !r.page_eose || edit_read(r) {
                    // Interruptions retain page coverage; discovery tails do not rotate live work.
                    let victim = self
                        .requests
                        .iter()
                        .filter(|(_, q)| {
                            q.relay == r.relay
                                && q.sent
                                && !self.standing(q)
                                && !edit_read(q)
                                && !eviction::protects_wire(&self.requests, q, now, stall_grace)
                                // Avoid replaying large finite hydration for every name.
                                && (q.live || q.eose || focused_page
                                    || !(q.filter.ids.is_some()
                                        || (q.filter.kinds.as_deref() == Some(&[3])
                                            && q.filter.tags.contains_key("p"))))
                                && (!visible_profile(q) || (focused_page && q.priority > 0))
                                && (q.priority != 0 || q.eose)
                                && ((focused_page && q.priority > 0)
                                    || visible_profile(r)
                                    // Never another read of the same list (the account's own lookup among
                                    // them): its answer is part of the edit's evidence.
                                    || (edit_read(r)
                                        && q.eose
                                        && !q.members.contains("~account-discovery")
                                        && !reads_same_list(r, q))
                                    || (owed && eviction::answered_wire(&self.requests, q))
                                    || (q.eose
                                        && ((q.list_watch
                                            && !r.members.contains("~account-discovery"))
                                            || ((r.members.contains("~account-discovery")
                                                || r.members
                                                    .iter()
                                                    .any(|m| m.starts_with("~publication:")))
                                                && !r.page_eose
                                                && q.live)
                                            || (r.filter.ids.is_some() && q.live)
                                            || ((slot_sharing(r) || counts_filter(&r.filter))
                                                && (slot_sharing(q) || q.live))
                                            || (r.live
                                                && !r.members.contains("~account-discovery")
                                                && slot_sharing(q))
                                            || (!r.members.contains("~account-discovery")
                                                && counts_filter(&q.filter))
                                            || (q.members.contains("~account-discovery")
                                                && (!r.members.contains("~account-discovery")
                                                    || !r.page_eose)))))
                        })
                        .min_by_key(|(_, q)| eviction::loss(&self.requests, q))
                        .map(|(id, _)| id.clone());
                    if let Some(victim) = victim {
                        let relay = r.relay.clone();
                        let rotate = slot_sharing(r) || r.live;
                        let wire = self.requests[&victim].wire_id.clone();
                        for q in self
                            .requests
                            .values_mut()
                            .filter(|q| q.relay == relay && q.wire_id == wire)
                        {
                            let answered = q.eose;
                            q.sent = false;
                            q.eose = false;
                            if rotate
                                && !q.members.contains("~account-discovery")
                                && (slot_sharing(q) || q.live)
                            {
                                q.ready_at = now + 1000;
                            }
                            // Rest completed live replays briefly during a focus storm.
                            if focused_page && q.live && q.page_eose {
                                q.ready_at = now.saturating_add(1000);
                            }
                            // Profile totals and the combined missing-account lookup
                            // can also trade a full slot with notifications every second.
                            // Rest only auxiliary reads here. A visible feed can have
                            // the same selector as a total and must resume promptly.
                            let passive = (q.purpose == "own" && q.filter.limit == Some(7))
                                || (q.purpose == "prefetch" && answered::provable_count(q))
                                || counts_filter(&q.filter)
                                || q.list_watch
                                || q.filter.limit == Some(1)
                                || q.filter.kinds.as_deref() == Some(&[5]);
                            if rotate && answered && passive {
                                q.rotate_at = now + ROTATION_REST_MS;
                            } else if answered && passive {
                                q.ready_at = q.ready_at.max(now + EVICTION_REST_MS);
                            }
                        }
                        self.close_group(&relay, &wire);
                    } else {
                        continue;
                    }
                } else {
                    continue;
                }
            } else {
                *count += 1;
            }
            self.send_group(&id, now, store);
        }
    }
}
