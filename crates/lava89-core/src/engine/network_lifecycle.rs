use super::*;
pub(super) const SOCKET_SILENCE_MS: u64 = 120_000;

impl Network {
    /// Hidden readers drop their subscriptions. An account that can post can
    /// reuse its configured write socket until the ordinary connection limit.
    pub(super) fn keep_hidden_writer(&self, url: &str, now: u64) -> bool {
        let r = &self.relays[url];
        self.hidden_views_since
            .is_some_and(|at| now.saturating_sub(at) < SOCKET_SILENCE_MS)
            && self
                .auth_active
                .as_ref()
                .is_some_and(|a| self.auth_signers.contains(a))
            && self.configured_reads.contains_key(url)
            && self.known.get(url).is_some_and(|config| config.write)
            && ((r.online
                && now.saturating_sub(r.last_rx) < SOCKET_SILENCE_MS
                && r.wake_probe.is_none_or(|probe| now < probe.deadline))
                || (r.connecting && now < r.retry_at))
    }

    pub fn connected_with_store(
        &mut self,
        relay: &str,
        now: u64,
        store: Option<&crate::store::Store>,
    ) {
        self.relay_opened(relay, now);
        self.tick_with_store(now, store);
    }

    // Equal traffic (including zero on a failed handshake) is common after a
    // shared outage. Interleave adjacent URLs across eight 125 ms slots within
    // the existing subsecond jitter budget. The host clock varies each retry.
    fn reconnect_offset(&self, relay: &str, now: u64) -> Option<u64> {
        // A lone route has no peers to stagger. Keep its watchdog deadline.
        if self.relays.len() == 1 {
            return None;
        }
        let rank = self.relays.keys().position(|url| url == relay)?;
        Some((rank as u64 * 5 % 8) * 125 + now % 121)
    }

    /// Record the open before the Worker tick stages any waiting outbox notes.
    pub fn relay_opened(&mut self, relay: &str, now: u64) {
        let offset = self.reconnect_offset(relay, now);
        if let Some(r) = self.relays.get_mut(relay) {
            // A foreground wake can bypass socket backoff on every route.
            r.discovery_after = if r.failures == 0 {
                0
            } else {
                now.saturating_add(offset.unwrap_or(0))
            };
            r.wake_probe = None;
            r.wake_rtt = None;
            r.read_rtt = None;
            r.note_read_pending = false;
            r.reply_watch = wake::ReplyWatch::Unproven;
            r.online = true;
            r.connected_since = Some(now);
            r.observed_request = false;
            r.connecting = false;
            r.last_rx = now;
        }
        self.note_relay_reachable(relay, now, false);
        if let Some(r) = self.relays.get_mut(relay) {
            r.upgrade_failed = false;
        }
    }
    pub fn disconnected(&mut self, relay: &str, now: u64) {
        self.interrupt_care(relay, crate::engine::wire::follow_care::Reason::Closed);
        self.observe_disconnect(relay, now);
        self.profiles_changed = true;
        self.quality_revision = self.quality_revision.wrapping_add(1);
        self.effects.push(Effect::Disconnect(relay.into()));
        // The publication bounds how long an interrupted write keeps its reconnect cadence.
        let posting = self.note_reconnect_scheduled(relay, now)
            || self.publications.values().any(|p| {
                !p.recovery_only
                    && p.recovery.get(relay) != Some(&note_recovery::Recovery::Retried)
                    && p.pending_on(relay, now)
            });
        let offset = self.reconnect_offset(relay, now);
        if let Some(r) = self.relays.get_mut(relay) {
            r.upgrade_failed |= r.connecting;
            r.note_read_pending = false;
            r.auth.disconnect();
            r.wake_probe = None;
            r.reply_watch = wake::ReplyWatch::Unproven;
            r.online = false;
            r.connecting = false;
            r.connected_since = None;
            r.last_error = Some("connection-lost".into());
            r.failures = r.failures.saturating_add(1);
            let offset = offset.unwrap_or(r.received % 997);
            r.retry_at = now.saturating_add((1000u64 << r.failures.min(6)) + offset);
            if posting {
                r.retry_at = r.retry_at.min(now + 1_500);
            }
        }
        for p in self.publications.values_mut() {
            let retry_until = now
                .saturating_add(publish_slots::NOTE_CONNECT_WAIT_MS)
                .min(p.delivery_until());
            if p.sent.remove(relay).is_some()
                && p.event.kind == 1
                && !p.reported_success
                && p.deliveries.get(relay).is_some_and(|s| s == "pending")
                && let Some(route) = p.route_deadlines.get_mut(relay)
            {
                *route = (retry_until, None);
            }
            if (p.recovery_only || p.recovery.get(relay) == Some(&note_recovery::Recovery::Retried))
                && p.deliveries
                    .get(relay)
                    .is_some_and(|state| state == "pending")
                && let Some((_, ack)) = p.route_deadlines.get_mut(relay)
            {
                *ack = Some(now);
            }
        }
        for r in self.requests.values_mut().filter(|r| r.relay == relay) {
            if r.ready_at == u64::MAX {
                r.ready_at = now;
                r.complete = false;
            }
            if !r.complete {
                r.sent = false;
                r.eose = false;
            }
        }
    }
    pub fn event(&mut self, relay: &str, e: &NostrEvent, now: u64) {
        if let Some(r) = self.relays.get_mut(relay) {
            r.last_rx = now;
            r.useful += 1;
            self.quality_revision = self.quality_revision.wrapping_add(1);
        }
        self.observe_verified(relay, e, now);
    }
    /// Exact copies of retained verified events advance resumption watermarks,
    /// but never earn first-arrival credit in Stats or quality ranking.
    pub fn observe_verified(&mut self, relay: &str, e: &NostrEvent, now: u64) {
        self.confirm_delivery(relay, &e.id, now);
        // Follow lists from broad follower-count reads must not evict author
        // hydration stamps. Only a directed owner read establishes list freshness.
        let owner_list = e.kind != 3
            || self.requests.values().any(|r| {
                r.relay == relay
                    && r.asked
                    && r.filter.tags.is_empty()
                    && r.filter
                        .kinds
                        .as_ref()
                        .is_some_and(|kinds| kinds.contains(&3))
                    && r.filter
                        .authors
                        .as_ref()
                        .is_some_and(|authors| authors.contains(&e.pubkey))
            });
        if relay.starts_with("ws") && owner_list && self.metadata.observed(e, now) {
            self.quality_revision = self.quality_revision.wrapping_add(1);
        }
        let mut first = None;
        let mut matched_delivery = false;
        for r in self
            .requests
            .values_mut()
            .filter(|r| r.relay == relay && lava89_protocol::matches_filter(e, &r.filter))
        {
            r.last_rx = now;
            matched_delivery |= r.sent || (r.asked && r.page_eose && r.received.contains(&e.id));
            if r.first_event_at.is_none()
                && (r.sent || (r.asked && r.page_eose && r.received.contains(&e.id)))
            {
                r.first_event_at = Some(now);
                first = Some(now.saturating_sub(r.sent_at));
            }
            // A future-dated event must not move the replay watermark past valid traffic.
            if e.created_at <= now / 1000 {
                r.last_event = Some(r.last_event.unwrap_or(0).max(e.created_at));
            }
        }
        // A healthy signed delivery resets transport backoff, never a mere handshake.
        // Explicit relay rate-limit cooldown retains its independent deadline.
        if matched_delivery
            && let Some(r) = self.relays.get_mut(relay)
            && r.online
            && r.connected_since
                .is_some_and(|at| now.saturating_sub(at) >= 10_000)
            && now >= r.cooldown_until
        {
            r.failures = 0;
        }
        if let Some(latency) = first
            && let Some(r) = self.relays.get_mut(relay)
        {
            self.optimizer.link.observe_rtt(latency);
            r.read_timing.observe(latency);
            r.first_event_ms = Some(
                r.first_event_ms
                    .map_or(latency, |old| (old * 7 + latency) / 8),
            );
            r.timeouts = r.timeouts.saturating_sub(1);
            self.quality_revision = self.quality_revision.wrapping_add(1);
        }
        if matched_delivery {
            self.note_read_recovered(relay, now);
        }
    }
}

#[cfg(test)]
#[path = "network_reconnect_test.rs"]
mod reconnect_tests;
