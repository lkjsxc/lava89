use super::super::wire::follow_care::Reason;
use super::*;
impl Network {
    /// Frame parsing and signature verification remain in protocol/core.
    pub fn message(&mut self, relay: &str, text: &str, now: u64) -> Option<NostrEvent> {
        self.message_with_transport(relay, text, now, false, |_| {}, None)
    }
    pub fn message_observed(
        &mut self,
        relay: &str,
        text: &str,
        now: u64,
        on_acceptance: impl FnOnce(&str),
    ) -> Option<NostrEvent> {
        self.message_with_transport(relay, text, now, true, on_acceptance, None)
    }

    pub(super) fn message_with_transport(
        &mut self,
        relay: &str,
        text: &str,
        now: u64,
        require_transport: bool,
        on_acceptance: impl FnOnce(&str),
        parsed: Option<lava89_protocol::RelayMessage>,
    ) -> Option<NostrEvent> {
        self.now = now;
        self.delivery_wire = None;
        self.clear_last_fetch();
        self.ingress
            .record(now, |bucket| bucket.bytes_in += text.len() as u64);
        if text.len() > 1024 * 1024 {
            self.taint_care(relay, Reason::Oversize);
            self.invalid_frames = self.invalid_frames.saturating_add(1);
            return None;
        }
        if let Some(r) = self.relays.get_mut(relay) {
            r.bytes_in += text.len() as u64;
        }
        let Some(msg) = parsed.or_else(|| lava89_protocol::parse_relay_message(text, None).ok())
        else {
            self.taint_care(relay, Reason::Malformed);
            self.invalid_frames = self.invalid_frames.saturating_add(1);
            return None;
        };
        if let Some(r) = self.relays.get_mut(relay) {
            r.last_rx = now;
            if matches!(r.reply_watch, wake::ReplyWatch::Waiting(_)) {
                r.reply_watch = wake::ReplyWatch::Answered;
            }
        }
        if self.care_frame(relay, &msg, now) {
            if let lava89_protocol::RelayMessage::Event { event, .. } = msg
                && self.delivery_wire.is_some()
            {
                return Some(event);
            }
            return None;
        }
        self.answered_wake(relay, &msg, now);
        match msg {
            lava89_protocol::RelayMessage::Auth(challenge) => self.auth_challenge(relay, challenge),
            lava89_protocol::RelayMessage::Event {
                subscription_id,
                event,
            } => {
                if let Some(r) = self.relays.get_mut(relay) {
                    r.received += 1;
                    let bytes = text.len() as u64;
                    r.event_bytes = Some(r.event_bytes.map_or(bytes, |old| (old * 7 + bytes) / 8));
                    self.quality_revision = self.quality_revision.wrapping_add(1);
                }
                if self.delivery_event(relay, &subscription_id, &event) {
                    return Some(event);
                }
                let mut accepted = false;
                for r in self.requests.values_mut().filter(|r| {
                    r.wire_id == subscription_id
                        && r.relay == relay
                        && r.sent
                        && lava89_protocol::matches_filter(&event, &r.filter)
                }) {
                    accepted = true;
                    r.wire_rows = true;
                    if !r.page_eose {
                        r.oldest = r.received.record(&event.id, event.created_at, r.page_limit);
                    }
                }
                if accepted {
                    self.observe_event_frame(relay, &subscription_id, &event, text.len(), now);
                    self.delivery_wire = Some((relay.into(), subscription_id));
                    return Some(event);
                }
                self.unmatched_frames = self.unmatched_frames.saturating_add(1);
            }
            lava89_protocol::RelayMessage::Eose(subscription_id) => {
                self.observe_end(
                    relay,
                    &subscription_id,
                    now,
                    super::super::fetch_records::Outcome::Ok,
                    text.len(),
                );
                self.close_delivery_check(relay, &subscription_id);
                let mut close = false;
                let mut first_latency = None;
                for r in self
                    .requests
                    .values_mut()
                    .filter(|r| r.wire_id == subscription_id && r.relay == relay && r.sent)
                {
                    self.profiles_changed = true;
                    self.quality_revision = self.quality_revision.wrapping_add(1);
                    if !r.eose {
                        first_latency.get_or_insert(now.saturating_sub(r.sent_at));
                    }
                    r.answered(now, self.verifying);
                    if !r.live {
                        r.complete = true;
                        r.sent = false;
                        close = true;
                    }
                }
                if let Some(latency) = first_latency
                    && let Some(peer) = self.relays.get_mut(relay)
                {
                    peer.reply_watch = wake::ReplyWatch::Answered;
                    peer.read_rtt = Some((now, latency));
                    self.optimizer.link.observe_rtt(latency);
                    peer.latency_ms = Some(
                        peer.latency_ms
                            .map_or(latency, |old| (old * 7 + latency) / 8),
                    );
                }
                if first_latency.is_some() {
                    self.note_read_recovered(relay, now);
                }
                if close {
                    self.send(relay, json!(["CLOSE", subscription_id]));
                }
            }
            lava89_protocol::RelayMessage::Closed {
                subscription_id,
                message,
            } => {
                if !self.current_wire(relay, &subscription_id) {
                    return None;
                }
                if capacity::subscription_limit(&message) {
                    self.capacity_closed(relay, &subscription_id, &message, now, false, text.len());
                    return None;
                }
                self.observe_end(
                    relay,
                    &subscription_id,
                    now,
                    super::super::fetch_records::Outcome::RelayClosed,
                    text.len(),
                );
                self.close_delivery_check(relay, &subscription_id);
                if self.auth_closed(relay, &subscription_id, &message, now) {
                    return None;
                }
                let split = !capacity::read_rate_limited(&message)
                    && self
                        .requests
                        .values()
                        .filter(|r| r.relay == relay && r.wire_id == subscription_id && r.sent)
                        .count()
                        > 1;
                if split && let Some(r) = self.relays.get_mut(relay) {
                    r.max_filters = 1;
                    r.single_filters = true;
                }
                if !capacity::read_rate_limited(&message)
                    && self
                        .requests
                        .values()
                        .any(|r| r.relay == relay && r.wire_id == subscription_id && r.sent)
                    && let Some(peer) = self.relays.get_mut(relay)
                {
                    peer.failures = peer.failures.saturating_add(1).min(8);
                }
                for r in self
                    .requests
                    .values_mut()
                    .filter(|r| r.wire_id == subscription_id && r.relay == relay && r.sent)
                {
                    self.profiles_changed = true;
                    self.quality_revision = self.quality_revision.wrapping_add(1);
                    if let Some(relay) = self.relays.get_mut(relay) {
                        relay.last_error = Some(message.chars().take(512).collect());
                        relay.last_closed = Some(now);
                    }
                    r.deadline = now;
                    r.complete = !split && !capacity::read_rate_limited(&message);
                    r.sent = false;
                    r.ready_at = if r.complete || split {
                        now
                    } else {
                        now + 30000
                    };
                    r.eose = false;
                }
                if capacity::read_rate_limited(&message) {
                    self.cool_down(relay, now);
                }
            }
            lava89_protocol::RelayMessage::Ok {
                event_id,
                accepted,
                message,
            } => {
                if require_transport
                    && !self.accepts_late_note_ok(&event_id, relay)
                    && self.publications.get(&event_id).is_some_and(|p| {
                        p.event.kind == 1 && !p.transport_confirmed.contains(relay)
                    })
                {
                    return None;
                }
                self.record_post_wire(&event_id, relay, now, Some(accepted));
                if !self.auth_answer(relay, &event_id, accepted, &message, now)
                    && (accepted || !self.auth_write(relay, &event_id, &message))
                {
                    let before = self.output.len();
                    self.answer_delivery(&event_id, relay, accepted, &message, now);
                    if let Some(Output::Result {
                        req, error: None, ..
                    }) = self.output.get(before)
                    {
                        on_acceptance(req);
                    }
                }
            }
            lava89_protocol::RelayMessage::Notice(message) => {
                if capacity::subscription_limit(&message) {
                    if let Some(wire) = capacity::notice_wire(&message)
                        && self.current_wire(relay, wire)
                    {
                        self.capacity_closed(relay, wire, &message, now, true, text.len());
                    }
                } else if capacity::read_rate_limited(&message) {
                    self.cool_down(relay, now);
                }
            }
        }
        None
    }
}
