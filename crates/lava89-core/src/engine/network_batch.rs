//! Immutable multi-filter envelopes. Logical limits/cursors and membership stay separate.
use super::*;
impl Network {
    pub(super) fn send_group(&mut self, id: &str, now: u64, store: Option<&crate::store::Store>) {
        let first = &self.requests[id];
        let relay = first.relay.clone();
        let direct = first.purpose == "library";
        let store = store.filter(|_| !self.relays[&relay].auth_required);
        let profile = first.filter.kinds.as_deref() == Some(&[0])
            && !first.members.contains("~account-discovery");
        // Do not attach unrelated large replies to an age-protected grant.
        let owed = self.owed_wait(first, now) != 0;
        let cap = if owed {
            1
        } else {
            self.relays[&relay].max_filters.clamp(1, 8)
        };
        let mut ids = vec![id.to_owned()];
        // Each logical quota/cursor survives inside the envelope. Never enlarge a
        // transmitted envelope; a later want uses a new gap request.
        let mut candidates: Vec<_> = self
            .requests
            .iter()
            .filter(|(key, r)| {
                first.owns_time(None)
                    && r.owns_time(None)
                    && key.as_str() != id
                    && r.relay == relay
                    && r.live == first.live
                    && !r.sent
                    && !(r.verification_retry && self.verifying)
                    && !r.complete
                    && !r.eose
                    && now >= r.ready_at
                    && if first.purpose == "library" {
                        r.purpose == "library" && first.members == r.members
                    } else if first.live {
                        first.union_safe
                            && r.union_safe
                            && first.priority <= 2
                            && r.priority <= 2
                            && (union::overlaps(&first.filter, &r.filter)
                                || (self.public_relay(&relay)
                                    && union::related(&first.filter, &r.filter)))
                    } else {
                        r.priority == first.priority
                            && (r.filter.kinds.as_deref() == Some(&[0]))
                                == (first.filter.kinds.as_deref() == Some(&[0]))
                    }
            })
            .collect();
        candidates.sort_by_key(|(key, r)| {
            (
                r.priority,
                std::cmp::Reverse(self.fetch_weight(r, now)),
                *key,
            )
        });
        ids.extend(
            candidates
                .iter()
                .take(cap - 1)
                .map(|(key, _)| (*key).clone()),
        );
        self.observe_batch_decision(id, &candidates, &ids, now);
        self.next = self.next.saturating_add(1);
        let wire = format!("w{}", self.next);
        let mut frame = vec![json!("REQ"), json!(wire)];
        for key in ids {
            let limit = self.planned_limit(&self.requests[&key], now);
            let r = &mut self.requests.get_mut(&key);
            let Some(r) = r else { continue };
            let wait = r.wait_bound();
            let mut filter = r.filter.clone();
            if let Some(at) = r.last_event.filter(|_| r.live && r.page_eose) {
                // Gift-wrap timestamps are randomized over the preceding two days.
                let overlap = if filter.kinds.as_ref().is_some_and(|ks| ks.contains(&1059)) {
                    172_802
                } else {
                    2
                };
                filter.since = Some(at.saturating_sub(overlap).max(filter.since.unwrap_or(0)));
            }
            if !r.asked
                && r.filter.since.is_none()
                && r.shard.is_none()
                && let Some(end) = self.answered.count_watermark(&r.relay, &r.filter)
            {
                // A held earlier count answer covers every target up to its EOSE.
                r.filter.since = Some(end.saturating_sub(2));
                filter.since = r.filter.since;
            }
            filter.limit = Some(limit);
            let resume = !r.page_eose && r.resume_ids(&mut filter, limit, store);
            frame.push(filter_to_value(&filter));
            if !r.page_eose && !resume {
                r.page_limit = filter.limit.unwrap_or(200) as usize;
                r.received.clear();
                r.oldest = None;
            }
            r.wire_id = wire.clone();
            r.verification_retry = false;
            if !r.asked {
                r.initial_deadline = now.saturating_add(wait);
            }
            r.fair_until = if owed {
                now.saturating_add(optimizer::FAIR_GRANT_MS)
            } else {
                0
            };
            r.sent = true;
            r.first_attempt = !r.asked;
            r.asked = true;
            r.sent_at = now;
            r.first_event_at = None;
            r.last_rx = now;
            r.deadline = now.saturating_add(wait);
            if !r.page_eose && now < r.initial_deadline {
                r.deadline = r.deadline.min(r.initial_deadline);
            }
        }
        if let Some(r) = self.relays.get_mut(&relay) {
            r.request_uses = r.request_uses.saturating_add(1);
        }
        self.send(&relay, Value::Array(frame));
        if !profile
            && !direct
            && let Some(r) = self.relays.get_mut(&relay)
        {
            r.next_req_at = now + 100;
        }
    }
    pub(in crate::engine) fn close_group(&mut self, relay: &str, wire: &str) {
        self.detached_selectors.remove(&(relay.into(), wire.into()));
        self.observe_end(
            relay,
            wire,
            self.now,
            super::super::fetch_records::Outcome::Cancelled,
            0,
        );
        for r in self
            .requests
            .values_mut()
            .filter(|r| r.relay == relay && r.wire_id == wire)
        {
            r.sent = false;
            if !r.complete {
                r.eose = false;
            }
        }
        self.send(relay, json!(["CLOSE", wire]));
    }
}
