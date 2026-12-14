use super::{publications::NOTE_ACK_WAIT_MS, *};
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
        // Feedback is synchronous in the Worker. Invalidate one failed socket
        // before any later effect or callback can claim progress on it.
        if !sent && self.relays.get(relay).is_some_and(|r| r.online) {
            self.disconnected(relay, now);
        }
        let frame = serde_json::from_str::<Value>(text).ok()?;
        if !sent && frame[0] == "REQ" {
            let wire = frame[1].as_str()?;
            for receipt in self.receipts.values_mut() {
                if receipt.checks.get(relay).is_some_and(|(id, _)| id == wire) {
                    receipt.checks.remove(relay);
                    receipt.checked.remove(relay);
                }
            }
        }
        if frame[0] != "EVENT" {
            return None;
        }
        let id = frame[1]["id"].as_str()?;
        if sent {
            self.record_post_wire(id, relay, now, None);
        }
        let ack_wait = NOTE_ACK_WAIT_MS.max(self.soft_first_event_bound().saturating_mul(2));
        let p = self.publications.get_mut(id)?;
        if sent {
            let first = p.transport_confirmed.is_empty();
            p.transport_confirmed.insert(relay.into());
            let deadline = p.delivery_until();
            if p.event.kind == 1
                && p.sent.contains_key(relay)
                && let Some((_, ack)) = p.route_deadlines.get_mut(relay)
            {
                *ack = Some(now.saturating_add(ack_wait).min(deadline));
            }
            let fallback =
                !p.default_notice_sent && p.default_routes.iter().any(|url| url == relay);
            if fallback {
                p.default_notice_sent = true;
                self.output
                    .push(Output::PublishFallback { req: p.req.clone() });
            }
            let note = (first && p.event.kind == 1).then(|| p.event.clone());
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
}
