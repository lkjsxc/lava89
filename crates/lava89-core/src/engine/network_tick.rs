use super::*;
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
        let mut counts = self.delivery_check_counts();
        let mut wires = BTreeSet::new();
        for r in self.requests.values().filter(|r| r.sent) {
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
            // Defer count buckets until the initial deadline, even across retries.
            if (counts_filter(&r.filter) || r.filter.kinds.as_deref() == Some(&[5]))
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
            if now < r.ready_at
                || (r.verification_retry && self.verifying)
                || r.sent
                || r.complete
                || r.eose
                || !self.relays.get(&r.relay).is_some_and(|s| s.online)
            {
                continue;
            }
            if now < self.relays[&r.relay].cooldown_until
                || (r.purpose != "library"
                    && !visible_profile(r)
                    && now < self.relays[&r.relay].next_req_at)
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
                            // A count, deletion or single-record watch that already reached
                            // EOSE has nothing new to ask for yet. Taking turns every second
                            // kept relays, planning and the Worker busy on an untouched page.
                            // It may still use a free slot at once; it only waits before it
                            // displaces another request again, and `since` covers the wait.
                            let passive = counts_filter(&q.filter)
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
        self.settle(now);
        if self.care.is_some() && !store.is_some_and(|s| s.pressure_admission_paused()) {
            self.schedule_care(now);
        }
    }
}
// Completed passive heads yield to initial account records. A visible member
// retains the view's priority, even when sharing the same notification request.
fn notification_watch(r: &Request) -> bool {
    let Some([account]) = r.page_filter.tags.get("p").map(Vec::as_slice) else {
        return false;
    };
    lava89_protocol::is_pubkey(account)
        && !r.members.is_empty()
        && r.members
            .iter()
            .all(|member| member.strip_prefix("~notifications:") == Some(account.as_str()))
}
/// A follow, mute or other list edit's read of the account's list: the edit waits on it (at most 20 s), so on a full
/// relay it may take the slot of an answered request, skips a rotated-out watch's rest, and keeps its own slot until
/// the edit settles.
fn edit_read(r: &Request) -> bool {
    r.members.iter().any(|m| m.starts_with("~list-action:"))
}
/// Whether `q` also reads an author and kind `r` reads.
fn reads_same_list(r: &Request, q: &Request) -> bool {
    let overlap = |a: &Option<Vec<String>>, b: &Option<Vec<String>>| {
        a.as_ref()
            .is_none_or(|a| b.as_ref().is_none_or(|b| a.iter().any(|x| b.contains(x))))
    };
    let kinds = match (&r.filter.kinds, &q.filter.kinds) {
        (Some(a), Some(b)) => a.iter().any(|k| b.contains(k)),
        _ => true,
    };
    kinds && overlap(&r.filter.authors, &q.filter.authors)
}
fn visible_profile(r: &Request) -> bool {
    r.priority <= 3
        && r.filter.kinds.as_deref() == Some(&[0])
        && !r.members.contains("~account-discovery")
}
pub(super) fn filter_live(f: &NostrFilter) -> bool {
    f.ids.is_none()
        && f.until.is_none()
        && f.kinds.as_ref().is_some_and(|ks| {
            ks.iter().any(|k| {
                matches!(
                    k,
                    1 | 5 | 6 | 7 | 41 | 42 | 1059 | 9735 | 10002 | 10005 | 10050 | 10063
                )
            })
        })
}
pub(super) fn counts_filter(f: &NostrFilter) -> bool {
    f.tags.contains_key("e")
        && matches!(
            f.kinds.as_deref(),
            Some([1, 6, 7, 9735] | [7, 16, 42, 9735] | [1, 6, 7, 16, 42, 9735] | [6, 7, 16])
        )
}
// Slots rotate between channels, follow and live watches; an evicted answered watch outlasts a finite burst.
const ROTATION_REST_MS: u64 = 60_000;
const EVICTION_REST_MS: u64 = 5_000;
fn slot_sharing(r: &Request) -> bool {
    r.members.iter().any(|m| {
        m.starts_with("~dm:") || m.starts_with("~dm-legacy:") || m.starts_with("~dm-list:")
    }) || r.list_watch
        || r.filter
            .kinds
            .as_ref()
            .is_some_and(|ks| ks.iter().any(|k| matches!(k, 5 | 40 | 41 | 42 | 10005)))
}
