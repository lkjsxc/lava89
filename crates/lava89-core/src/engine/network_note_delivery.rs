use super::*;
use crate::engine::protocol::Delivery;

impl Network {
    /// A post or reaction from this device that no relay has been sent yet.
    pub(in crate::engine) fn unwritten_publication(&self) -> bool {
        self.publications
            .values()
            .any(|p| !p.recovery_only && !p.reported_success && p.sent.is_empty())
    }

    pub fn commit_note_checkpoint(&mut self, revision: u64, now: u64) {
        let first = self.note_outbox.first_checkpoints(revision);
        self.note_outbox.committed(revision);
        for id in first {
            if let Some(publication) = self.publications.get(&id) {
                self.output.push(Output::PublishSigned {
                    req: publication.req.clone(),
                    id: id.clone(),
                });
            }
            self.start_note_delivery(&id, now);
        }
    }

    pub fn grant_note_delivery(&mut self, id: &str, now: u64) {
        self.note_outbox.set_delivery_owner(id, true);
        self.start_note_delivery(id, now);
    }

    fn start_note_delivery(&mut self, id: &str, now: u64) {
        if self.note_outbox.blocked_delivery(id) {
            return;
        }
        let Some(p) = self.publications.get_mut(id) else {
            return;
        };
        let wait = publications::PUBLICATION_WAIT_MS;
        let elapsed = now.saturating_sub(p.deadline.saturating_sub(wait));
        p.deadline = now.saturating_add(wait);
        p.connect_late = false;
        if p.author_route_wait_until != 0 {
            p.author_route_wait_until = p.author_route_wait_until.saturating_add(elapsed);
        }
        for (connect, _) in p.route_deadlines.values_mut() {
            *connect = connect.saturating_add(elapsed);
        }
    }

    pub(in crate::engine) fn apply_note_opt_out(&mut self, id: &str, blocked: &BTreeSet<String>) {
        let Some(p) = self.publications.get_mut(id) else {
            return;
        };
        let mut changed = Vec::new();
        for url in blocked {
            p.recovery.remove(url);
            p.route_deadlines.remove(url);
            let Some(state) = p
                .deliveries
                .get_mut(url)
                .filter(|state| *state == "pending")
            else {
                continue;
            };
            *state = if p.attempted.contains(url) {
                "timeout"
            } else {
                "skipped"
            }
            .into();
            changed.push(Delivery {
                relay: url.clone(),
                state: state.clone(),
                message: None,
            });
        }
        if !changed.is_empty() {
            self.output.push(Output::Delivery {
                req: p.req.clone(),
                deliveries: p.delivery(),
            });
            self.update_publication(id, &changed);
            self.cancel_publication_sends(id, |relay| blocked.contains(relay));
        }
    }

    pub(in crate::engine) fn track_note_routes(
        &mut self,
        id: &str,
        list: Option<String>,
        defaults: Vec<String>,
        now: u64,
        discovery_active: bool,
    ) {
        if let Some(p) = self.publications.get_mut(id) {
            p.author_route_wait_until = if list.is_none() && discovery_active {
                now.saturating_add(18_000)
            } else {
                0
            };
            p.author_list = list;
            p.default_routes = defaults;
        }
    }
    pub(in crate::engine) fn note_unconfirmed(&self, id: &str) -> bool {
        self.receipts.get(id).is_some_and(|r| {
            !r.echo_confirmation
                && !r.deliveries.iter().any(|d| d.state == "accepted")
                && r.deliveries
                    .iter()
                    .any(|d| matches!(d.state.as_str(), "timeout" | "rejected"))
        })
    }

    pub(in crate::engine) fn connecting_event(&self, id: &str) -> bool {
        self.publications
            .get(id)
            .is_some_and(|p| p.connect_late && p.attempted.is_empty())
    }

    pub(in crate::engine) fn update_note_connection_phases(&mut self, now: u64) -> bool {
        let mut changed = false;
        for p in self.publications.values_mut() {
            if p.event.kind == 1 && !p.connect_late && now >= p.deadline.saturating_sub(27_000) {
                p.connect_late = true;
                changed |= p.attempted.is_empty();
            }
        }
        changed
    }

    pub(super) fn expire_publish_routes(&mut self, now: u64) {
        let mut updates = Vec::new();
        for (id, p) in &mut self.publications {
            if self.note_outbox.blocked_delivery(id) {
                continue;
            }
            let mut expired = Vec::new();
            let retained = self.note_outbox.pending(id);
            let deadline = p.delivery_until();
            p.route_deadlines.retain(|relay, (connect, ack)| {
                let Some(state) = p.deliveries.get_mut(relay) else {
                    return false;
                };
                // A retry started inside the route window gets its actual upgrade budget.
                if *state == "pending"
                    && p.event.kind == 1
                    && ack.is_none()
                    && let Some(peer) = self.relays.get(relay).filter(|r| r.connecting)
                {
                    *connect = (*connect).max(peer.retry_at).min(deadline);
                }
                let until = ack.unwrap_or(*connect);
                if *state == "timeout" {
                    return now < until.saturating_add(10_000);
                }
                if *state != "pending" {
                    return false;
                }
                let unavailable = p.event.kind == 1
                    && self.relays.get(relay).is_some_and(|r| {
                        r.write_cooldown_until >= until
                            || (!r.online && !r.connecting && r.retry_at >= until)
                    });
                if now < until && !unavailable {
                    return true;
                }
                if retained
                    && !p.recovery_only
                    && self.known.get(relay).is_some_and(|usage| usage.write)
                    && self.relays.get(relay).is_some_and(|r| {
                        !r.online
                            && now >= r.write_cooldown_until
                            && (!p.attempted.contains(relay) || r.upgrade_failed)
                    })
                {
                    p.recovery
                        .entry(relay.clone())
                        .or_insert(note_recovery::Recovery::Scheduled);
                }
                *state = if p.event.kind != 1 && p.observed.contains(relay) {
                    "accepted"
                } else {
                    "timeout"
                }
                .into();
                expired.push(Delivery {
                    relay: relay.clone(),
                    state: state.clone(),
                    message: None,
                });
                if *state == "timeout" && p.attempted.contains(relay) {
                    // Start the late-reply opportunity when the Worker observes expiry.
                    *connect = now;
                    *ack = None;
                    true
                } else {
                    false
                }
            });
            if !expired.is_empty()
                && (p.discovery_pending || p.deliveries.values().any(|s| s == "pending"))
            {
                updates.push((id.clone(), p.req.clone(), expired, p.delivery()));
            }
        }
        for (id, req, expired, deliveries) in updates {
            self.update_publication(&id, &expired);
            self.output.push(Output::Delivery { req, deliveries });
        }
    }
}

impl crate::engine::Engine {
    pub fn publication_frame_sent(&mut self, relay: &str, frame: &str, sent: bool, now: u64) {
        if let Some(note) = self
            .network
            .publication_frame_sent_at(relay, frame, sent, now)
        {
            if self.tentative_notes.contains(&note.id) && self.pending.activate(&note.id) {
                self.tentative_notes.remove(&note.id);
            }
            self.invalidate();
        }
    }
}
