use super::*;
pub(super) const NOTE_ACK_WAIT_MS: u64 = 8_000;
pub(super) const PUBLICATION_WAIT_MS: u64 = 30_000;

impl Publication {
    pub(in crate::engine) fn delivery_until(&self) -> u64 {
        if self.reported_success && matches!(self.event.kind, 1 | 5) {
            self.deadline.saturating_add(90_000)
        } else {
            self.deadline
        }
    }
}
impl Network {
    pub fn pending_event(&self, id: &str) -> bool {
        self.note_outbox.pending(id)
            || self
                .publications
                .get(id)
                .is_some_and(|p| !p.reported_success)
    }
    pub(in crate::engine) fn stage_publication(
        &mut self,
        req: String,
        event: NostrEvent,
        mut routes: Vec<crate::engine::publication_plan::Destination>,
        now: u64,
        auth_account: String,
    ) -> bool {
        if !self.can_stage_publication(&event.id) {
            self.output.push(Output::Error {
                req: Some(req),
                code: "publication-limit".into(),
            });
            return false;
        }
        let deadline = now.saturating_add(PUBLICATION_WAIT_MS);
        let mut waiting = std::collections::VecDeque::new();
        let mut route_deadlines = BTreeMap::new();
        let mut deliveries = BTreeMap::new();
        let mut inbox_routes = 0;
        if event.kind != 1 {
            self.release_publication_relays();
        }
        for route in routes.iter_mut().filter(|d| d.state == "pending") {
            let url = &route.url;
            if event.kind != 1 && self.admit_non_note_route(url, now) {
                publish_slots::reconnect_now(&mut self.relays, url, now);
                route_deadlines.insert(url.clone(), (deadline, None));
            } else if matches!(event.kind, 1 | 5) {
                // Expanded deletion plans can have more destinations than the common pool.
                waiting.push_back(url.clone());
            } else {
                route.state = "skipped".into();
                route.reason = Some("capacity".into());
                continue;
            }
            deliveries.insert(url.clone(), "pending".into());
            inbox_routes += usize::from(route.rule != "own");
        }
        if event.kind == 1 {
            waiting
                .make_contiguous()
                .sort_by_key(|url| self.publication_priority(url, now));
        }
        self.remember_publication(&event, routes, now);
        let recipients = crate::engine::publication_discovery::recipients(&event);
        let discovery_pending = !recipients.is_empty();
        self.publications.insert(
            event.id.clone(),
            Publication {
                req,
                event,
                counted_act: false,
                auth_account,
                deadline,
                deliveries,
                waiting,
                route_deadlines,
                recovery: BTreeMap::new(),
                recovery_only: false,
                sent: BTreeMap::new(),
                attempted: BTreeSet::new(),
                messages: BTreeMap::new(),
                observed: BTreeSet::new(),
                transport_confirmed: BTreeSet::new(),
                reported_success: false,
                recipients,
                inbox_routes,
                discovery_pending,
                author_list: None,
                author_route_wait_until: 0,
                default_routes: Vec::new(),
                default_notice_sent: false,
                connect_late: false,
            },
        );
        true
    }
    pub(in crate::engine) fn admit_non_note_route(&mut self, url: &str, now: u64) -> bool {
        self.relays.contains_key(url) || self.admit_reader(url, now)
    }

    pub(super) fn send_pending(&mut self, now: u64) {
        let mut frames = Vec::new();
        let mut updates = Vec::new();
        let wake_grace = self.soft_first_event_bound().saturating_mul(2);
        for p in self
            .publications
            .values_mut()
            .filter(|p| now < p.delivery_until() && !self.note_outbox.blocked_delivery(&p.event.id))
        {
            let before = p.attempted.len();
            let counted_act = p.counted_act;
            for (relay, (_, ack)) in &mut p.route_deadlines {
                let durable = p.event.kind == 1 && self.note_outbox.enabled;
                if durable
                    && p.attempted.contains(relay)
                    && (p.sent.contains_key(relay) || p.reported_success)
                {
                    continue;
                }
                if p.deliveries.get(relay).is_some_and(|s| s == "pending")
                    // Silence after a successful socket write calls for readback, not a resend.
                    && !(counted_act && p.transport_confirmed.contains(relay))
                    && p.sent
                        .get(relay)
                        .is_none_or(|at| now.saturating_sub(*at) >= 5000)
                    && self.relays.get(relay).is_some_and(|r| {
                        r.online
                            // A fresh note can await an already pending, measured wake.
                            && (!durable
                                || p.attempted.contains(relay)
                                || r.wake_probe.is_none_or(|probe| !probe.short_foreground(wake_grace)))
                            && now >= r.write_cooldown_until
                            && !r.auth.writes.contains(&p.event.id)
                    })
                {
                    p.sent.insert(relay.clone(), now);
                    if p.attempted.insert(relay.clone()) && p.event.kind == 1 {
                        *ack = Some(now.saturating_add(NOTE_ACK_WAIT_MS));
                    }
                    frames.push((relay.clone(), p.event.clone()));
                }
            }
            if before != p.attempted.len() {
                updates.push((p.req.clone(), p.delivery()));
            }
        }
        for (req, deliveries) in updates {
            self.output.push(Output::Delivery { req, deliveries });
        }
        for (relay, event) in frames {
            self.send(&relay, json!(["EVENT", event]));
            self.probe_quiet_write(&relay, now);
        }
    }
    pub(super) fn release_publication_relays(&mut self) {
        let idle: Vec<_> = self
            .relays
            .keys()
            .filter(|url| {
                (self.relays[*url].publish_only || !self.relay_order.contains(url))
                    // A selected outbox reader stays while selected. Dropping it here made
                    // every plan admit it again and fetch its relay information again.
                    && !self.read_outboxes.contains(*url)
                    && !self.custom_readers.contains(*url)
                    && !(self.relays[*url].online && self.delivery_connection_wanted(url, self.now))
                    && !self.requests.values().any(|r| &r.relay == *url)
                    && !self
                        .publications
                        .values()
                        .any(|p| p.deliveries.get(*url).is_some_and(|s| s == "pending"))
            })
            .cloned()
            .collect();
        if !idle.is_empty() {
            for url in &idle {
                if let Some(relay) = self.relays.get_mut(url)
                    && (relay.online || relay.connecting)
                {
                    self.effects.push(Effect::Disconnect(url.clone()));
                    if relay.connecting {
                        relay.connecting = false;
                        relay.retry_at = self.now.saturating_add(2_000);
                    }
                }
            }
            self.remember_quality(self.now);
        }
        for url in idle {
            self.relays.remove(&url);
        }
    }
    pub(super) fn settle(&mut self, now: u64) {
        self.settle_reads(now);
        self.metadata_finished();
        let ids: Vec<_> = self
            .publications
            .iter()
            .filter(|(id, _)| !self.note_outbox.blocked_delivery(id))
            .filter(|(_, p)| {
                now >= p.delivery_until()
                    || ((!p.discovery_pending || now >= p.deadline)
                        && (p.reported_success || now >= p.author_route_wait_until)
                        && p.deliveries.values().all(|s| s != "pending"))
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            if let Some(p) = self.publications.remove(&id) {
                self.finish_delivery(id, p, now);
            }
        }
        self.check_deliveries(now);
        self.expire_counted_act_receipts(now);
        self.release_publication_relays();
    }
}

impl Network {
    pub fn publish(
        &mut self,
        req: String,
        event: NostrEvent,
        routes: Vec<crate::engine::publication_plan::Destination>,
        now: u64,
    ) {
        let account = if event.kind == 1059 {
            String::new()
        } else {
            event.pubkey.clone()
        };
        self.publish_as(req, event, routes, now, account);
    }

    /// Gift wraps require their original sender; their event pubkey is ephemeral.
    pub fn publish_as(
        &mut self,
        req: String,
        event: NostrEvent,
        routes: Vec<crate::engine::publication_plan::Destination>,
        now: u64,
        account: String,
    ) {
        self.stage_publication(req, event, routes, now, account);
        self.tick(now);
    }
}
