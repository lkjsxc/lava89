//! Sent-route receipts survive the send deadline. No event bodies are retained.
use super::{publications::NOTE_ACK_WAIT_MS, *};
use crate::{engine::protocol::Delivery, kinds::durable_composer};
pub(super) struct Receipt {
    pub req: String,
    pub deliveries: Vec<Delivery>,
    pub finished_at: u64,
    pub checked: BTreeSet<String>,
    pub echo_confirmation: bool,
    // At most one five-second finite check per sent relay.
    pub checks: BTreeMap<String, (String, u64)>,
}
impl Publication {
    pub(in crate::engine) fn delivery(&self) -> Vec<Delivery> {
        self.deliveries
            .iter()
            .filter(|(url, _)| self.attempted.contains(*url))
            .map(|(relay, state)| Delivery {
                relay: relay.clone(),
                state: state.clone(),
                message: self.messages.get(relay).cloned(),
            })
            .collect()
    }

    fn connection_error(&self) -> &'static str {
        let had_route = self.deliveries.values().any(|state| state != "skipped");
        if durable_composer(self.event.kind) && had_route {
            "relay-unreachable"
        } else {
            "no-relays"
        }
    }
}
impl Network {
    /// A failed socket send preserves any earlier transport confirmation.
    pub fn publication_frame_sent(
        &mut self,
        relay: &str,
        text: &str,
        sent: bool,
    ) -> Option<NostrEvent> {
        self.publication_frame_sent_at(relay, text, sent, self.now)
    }

    pub(in crate::engine) fn publication_frame_sent_at(
        &mut self,
        relay: &str,
        text: &str,
        sent: bool,
        now: u64,
    ) -> Option<NostrEvent> {
        let frame = serde_json::from_str::<Value>(text).ok()?;
        if frame[0] != "EVENT" {
            return None;
        }
        let id = frame[1]["id"].as_str()?;
        if sent {
            self.record_post_wire(id, relay, now, None);
        }
        let p = self.publications.get_mut(id)?;
        if sent {
            let first = p.transport_confirmed.is_empty();
            if p.transport_confirmed.insert(relay.into())
                && durable_composer(p.event.kind)
                && let Some((_, ack)) = p.route_deadlines.get_mut(relay)
            {
                *ack = Some(now.saturating_add(NOTE_ACK_WAIT_MS));
            }
            let fallback =
                !p.default_notice_sent && p.default_routes.iter().any(|url| url == relay);
            if fallback {
                p.default_notice_sent = true;
                self.output
                    .push(Output::PublishFallback { req: p.req.clone() });
            }
            let note = (first && durable_composer(p.event.kind)).then(|| p.event.clone());
            self.profiles_changed |= note.is_some();
            return note;
        } else if !p.transport_confirmed.contains(relay) && p.attempted.remove(relay) {
            p.observed.remove(relay);
            if let Some((_, ack)) = p.route_deadlines.get_mut(relay) {
                *ack = None;
            }
            self.output.push(Output::Delivery {
                req: p.req.clone(),
                deliveries: p.delivery(),
            });
        }
        None
    }
    pub(super) fn prune_receipts(&mut self) {
        let remove: Vec<_> = self
            .receipts
            .iter()
            .filter(|(id, r)| {
                !self.delivery_watches.contains(&r.req) && !self.retained_delivery(id)
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in remove {
            if let Some(r) = self.receipts.remove(&id) {
                for (url, (wire, _)) in r.checks {
                    self.send(&url, json!(["CLOSE", wire]));
                }
            }
        }
    }
    pub(super) fn finish_delivery(&mut self, id: String, mut p: Publication, now: u64) {
        let echo_confirmation = !durable_composer(p.event.kind);
        for (url, state) in &mut p.deliveries {
            if *state == "pending" || (*state == "timeout" && echo_confirmation) {
                *state = if echo_confirmation && p.observed.contains(url) {
                    "accepted"
                } else {
                    "timeout"
                }
                .into();
            }
        }
        let all = p
            .deliveries
            .iter()
            .map(|(relay, state)| Delivery {
                relay: relay.clone(),
                state: state.clone(),
                message: p.messages.get(relay).cloned(),
            })
            .collect::<Vec<_>>();
        self.update_publication(&id, &all);
        let deliveries = p.delivery();
        self.note_outbox
            .finished(&id, &deliveries, &all, p.recovery_only, now);
        self.output.push(Output::Delivery {
            req: p.req.clone(),
            deliveries: deliveries.clone(),
        });
        if !p.reported_success {
            self.output.push(Output::Result {
                req: p.req.clone(),
                id: Some(id.clone()),
                error: deliveries.is_empty().then(|| p.connection_error().into()),
                deliveries: deliveries.clone(),
            });
        }
        let mut receipt = Receipt {
            req: p.req,
            deliveries,
            finished_at: now,
            checked: BTreeSet::new(),
            echo_confirmation,
            checks: BTreeMap::new(),
        };
        if p.recovery_only {
            self.keep_note_receipts(&id, &mut receipt);
        }
        self.receipts.insert(id, receipt);
        self.prune_receipts();
    }
    pub(super) fn answer_delivery(
        &mut self,
        id: &str,
        relay: &str,
        accepted: bool,
        message: &str,
        now: u64,
    ) {
        let limited = !accepted && quality::limited(message);
        let publication = self.publications.get(id);
        let retry = limited && publication.is_some_and(|p| !durable_composer(p.event.kind));
        let previous_note = !retry && self.accepts_late_note_ok(id, relay);
        let update = if let Some(p) = self
            .publications
            .get_mut(id)
            .filter(|p| p.awaits_ok(relay, retry))
        {
            if !retry {
                p.route_deadlines.remove(relay);
                p.deliveries.insert(
                    relay.into(),
                    if accepted { "accepted" } else { "rejected" }.into(),
                );
                if !message.is_empty() {
                    p.messages
                        .insert(relay.into(), message.chars().take(512).collect());
                }
            }
            let deliveries = p.delivery();
            if !accepted && self.note_outbox.pending(id) && message.starts_with("invalid:") {
                p.deadline = now;
            }
            if accepted && !p.reported_success {
                p.reported_success = true;
                self.output.push(Output::Result {
                    req: p.req.clone(),
                    id: Some(id.into()),
                    deliveries: deliveries.clone(),
                    error: None,
                });
            }
            Some((p.req.clone(), deliveries))
        } else if let Some(r) = self
            .receipts
            .get_mut(id)
            .filter(|_| previous_note || !self.publications.contains_key(id))
        {
            let Some(d) = r
                .deliveries
                .iter_mut()
                .find(|d| d.relay == relay && d.state == "timeout")
            else {
                return;
            };
            d.state = if accepted { "accepted" } else { "rejected" }.into();
            d.message = (!message.is_empty()).then(|| message.chars().take(512).collect());
            Some((r.req.clone(), r.deliveries.clone()))
        } else {
            None
        };
        if let Some((req, deliveries)) = update {
            self.note_outbox.accepted(id, &deliveries, now);
            self.update_publication(id, &deliveries);
            self.output.push(Output::Delivery { req, deliveries });
            let check = self
                .receipts
                .get_mut(id)
                .and_then(|r| r.checks.remove(relay));
            if let Some((wire, _)) = check {
                self.send(relay, json!(["CLOSE", wire]));
            }
            self.profiles_changed = true;
            self.quality_revision = self.quality_revision.wrapping_add(1);
            if limited && self.publications.contains_key(id) {
                self.cool_down_writes(relay, now);
            }
        }
    }
    pub(super) fn confirm_delivery(&mut self, relay: &str, id: &str, now: u64) {
        if let Some(p) = self.publications.get_mut(id) {
            if !durable_composer(p.event.kind) && p.attempted.contains(relay) {
                p.observed.insert(relay.into());
            }
            return;
        }
        if self.receipts.get(id).is_none_or(|r| !r.echo_confirmation) {
            return;
        }
        self.answer_delivery(id, relay, true, "", now);
    }
}
