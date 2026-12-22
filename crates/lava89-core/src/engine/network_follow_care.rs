//! Non-shareable, finite probes: one spare subscription per relay.
use super::super::wire::follow_care::{Reason, Skipped};
use super::*;
use lava89_protocol::RelayMessage as Message;

impl Network {
    // Policy excludes connectivity: a lost socket ends one attempt, whereas
    // an auth gate or a changed read permission revokes already shown data.
    pub(in crate::engine) fn care_public(&self, relay: &str) -> bool {
        relay.len() <= 255
            && self.known.get(relay).is_some_and(|r| r.read)
            && !self.transport_blocked(relay)
            && self.stats_relay_label(relay) == relay
    }

    /// A public relay outside the reader's settings that lava89 already reads
    /// other people's notes from. Never one the reader switched off.
    pub(in crate::engine) fn care_outside(&self, relay: &str) -> bool {
        relay.len() <= 255
            && !self.configured_reads.contains_key(relay)
            && self.known.get(relay).is_none_or(|r| r.read)
            && !self.transport_blocked(relay)
            && self.stats_relay_label(relay) == relay
    }

    pub(in crate::engine) fn care_permitted(&self, relay: &str) -> bool {
        self.has_reader(relay)
            && match self.configured_reads.get(relay) {
                Some(on) => *on && self.care_public(relay),
                None => self.care_outside(relay),
            }
    }

    /// The reader's own relays first, then others already open, best first.
    pub(in crate::engine) fn care_routes(&self, now: u64) -> (Vec<String>, Skipped) {
        // Count the union once. Disabled and deferred settings can lack a socket.
        let mut skipped = Skipped::default();
        let mut routes = vec![];
        for (url, r) in &self.relays {
            if self.configured_reads.contains_key(url) {
                continue;
            } else if r.online && !r.publish_only && self.care_outside(url) {
                routes.push((true, std::cmp::Reverse(r.quality_weight(now)), url.clone()));
            } else {
                skipped.unconfigured += 1;
            }
        }
        for (url, enabled) in &self.configured_reads {
            if !enabled {
                skipped.disabled += 1;
            } else if !self.care_public(url) {
                skipped.blocked += 1;
            } else if let Some(r) = self.relays.get(url).filter(|r| r.online && !r.publish_only) {
                routes.push((false, std::cmp::Reverse(r.quality_weight(now)), url.clone()));
            } else {
                skipped.offline += 1;
            }
        }
        routes.sort_unstable();
        (routes.into_iter().map(|(_, _, url)| url).collect(), skipped)
    }

    /// The reader's own relay usually fills every slot with live reads that never
    /// finish, so a press gets one slot of its own beyond them. A relay that
    /// states a tighter limit, or has refused one, keeps the ordinary cap.
    fn care_extra(r: &Relay) -> bool {
        r.capacity.is_none() && r.max_reqs >= 4
    }

    pub(in crate::engine) fn care_spare(&self, relay: &str, now: u64) -> bool {
        let Some(r) = self.relays.get(relay) else {
            return false;
        };
        if !self.care_permitted(relay)
            || !r.online
            || now < r.next_req_at
            || now < r.cooldown_until
            || r.wake_probe.is_some()
        {
            return false;
        }
        let used = self.open_wires().get(relay).copied().unwrap_or(0);
        if Self::care_extra(r) {
            return used <= r.slot_cap(now);
        }
        used < r.slot_cap(now)
            && !self
                .requests
                .values()
                .any(|q| q.relay == relay && !q.sent && !q.complete && !q.eose && now >= q.ready_at)
    }

    pub(in crate::engine) fn send_care(&mut self, relay: &str, wire: &str, account: &str) {
        let filter = NostrFilter {
            authors: Some(vec![account.into()]),
            kinds: Some(vec![3]),
            limit: Some(1),
            ..Default::default()
        };
        // Do not arm ordinary stall/reconnect or delay the next reader.
        let watch = self.relays[relay].reply_watch;
        self.send(relay, json!(["REQ", wire, filter_to_value(&filter)]));
        if let Some(peer) = self.relays.get_mut(relay) {
            peer.reply_watch = watch;
        }
    }

    // Ordinary groups and delivery checks book their slots before send().
    // A wake probe has its own slot, outside the ordinary wire map.
    pub(super) fn yield_care_slot(&mut self, relay: &str) {
        if self
            .care
            .as_ref()
            .is_some_and(|p| p.wires().any(|url| url == relay))
            && self.relays.get(relay).is_some_and(|r| {
                let used = self.open_wires().get(relay).copied().unwrap_or_default();
                used + usize::from(r.wake_probe.is_some())
                    > r.slot_cap(self.now) + usize::from(Self::care_extra(r))
            })
        {
            self.interrupt_care(relay, Reason::Capacity);
        }
    }

    pub(in crate::engine) fn interrupt_care(&mut self, relay: &str, reason: Reason) {
        if let Some(wire) = self.care.as_mut().and_then(|p| p.interrupt(relay, reason)) {
            self.close_care(relay, &wire);
        }
    }

    pub(in crate::engine) fn close_care(&mut self, relay: &str, wire: &str) {
        // A revocation can happen before the Worker drains this turn's effects.
        let prefix = format!(r#"["REQ","{wire}","#);
        let queued = self.effects.len();
        self.effects.retain(|e| {
            !matches!(e, Effect::Send(url, text)
            if url == relay && text.starts_with(&prefix))
        });
        if self.effects.len() == queued {
            self.send(relay, json!(["CLOSE", wire]));
        }
    }

    pub(super) fn care_frame(&mut self, relay: &str, msg: &Message, now: u64) -> bool {
        if self.care.is_none() {
            return false;
        }
        match msg {
            Message::Event {
                subscription_id: wire,
                event,
            } if wire.starts_with("fc-") => {
                if self.care_permitted(relay) && self.admit_care(relay, wire, event, now) {
                    self.delivery_wire = Some((relay.into(), wire.clone()));
                }
                true
            }
            Message::Eose(wire) if wire.starts_with("fc-") => {
                if self.end_care(relay, wire, None, now) {
                    self.close_care(relay, wire);
                }
                true
            }
            Message::Closed {
                subscription_id: wire,
                message,
            } if wire.starts_with("fc-") => {
                let reason = if capacity::read_rate_limited(message) {
                    Reason::RateLimited
                } else if capacity::subscription_limit(message) {
                    Reason::Capacity
                } else {
                    Reason::Closed
                };
                if self.end_care(relay, wire, Some(reason), now) {
                    if message.starts_with("auth-required:") {
                        self.mark_auth_required(relay);
                    } else if reason == Reason::RateLimited {
                        self.cool_down(relay, now);
                    }
                }
                true
            }
            Message::Notice(message) => {
                if let Some(wire) = capacity::notice_wire(message)
                    && self.end_care(relay, wire, Some(Reason::Closed), now)
                {
                    self.close_care(relay, wire);
                } else if capacity::read_rate_limited(message) {
                    self.interrupt_care(relay, Reason::RateLimited);
                }
                false
            }
            _ => false,
        }
    }
}

#[cfg(test)]
impl Network {
    pub(in crate::engine) fn hold_fixture_sockets(&mut self, until: u64) {
        self.library_idle_until = until;
    }
}
