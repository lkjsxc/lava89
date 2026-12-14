//! Sent-route receipts survive the send deadline. No event bodies are retained.
use super::*;
#[path = "network_frame_result.rs"]
mod frame;
use crate::engine::protocol::Delivery;
pub(super) struct Receipt {
    pub req: String,
    pub deliveries: Vec<Delivery>,
    pub finished_at: u64,
    pub checked: BTreeSet<String>,
    pub echo_confirmation: bool,
    pub act_deadline: Option<u64>,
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
        if self.event.kind == 1 && self.deliveries.values().any(|state| state != "skipped") {
            "relay-unreachable"
        } else {
            "no-relays"
        }
    }
}
impl Network {
    pub(super) fn prune_receipts(&mut self) {
        let remove: Vec<_> = self
            .receipts
            .iter()
            .filter(|(id, r)| {
                !r.resolving_act()
                    && !self.delivery_watches.contains(&r.req)
                    && !self.retained_delivery(id)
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
        let echo_confirmation = p.event.kind != 1;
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
        let act_deadline = p.counted_act_deadline(&deliveries, now);
        self.note_outbox
            .finished(&id, &deliveries, &all, p.recovery_only, now);
        self.output.push(Output::Delivery {
            req: p.req.clone(),
            deliveries: deliveries.clone(),
        });
        if !p.reported_success && act_deadline.is_none() {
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
            act_deadline,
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
        let retry = limited && self.publications.get(id).is_some_and(|p| p.event.kind != 1);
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
            } else if p.counted_act {
                p.sent.remove(relay);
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
            self.resolve_counted_act_receipt(id, now);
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
}
