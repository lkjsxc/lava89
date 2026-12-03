//! Browser wakes from all ports share one bounded check per open relay.
use super::*;

#[derive(Clone, Copy)]
pub(in crate::engine) struct Probe {
    id: u64,
    pub(super) deadline: u64,
}

impl Probe {
    fn wire(self) -> String {
        format!("wake{}", self.id)
    }
}

impl Network {
    pub fn wake_relays(&mut self, now: u64) {
        if now < self.next_wake {
            // A second outage can follow an answered probe inside the debounce period.
            self.wake_pending = true;
            return;
        }
        self.wake_pending = false;
        let grace = self.soft_first_event_bound().saturating_mul(2);
        self.next_wake = now.saturating_add(grace);
        self.next = self.next.saturating_add(1);
        let probe = Probe {
            id: self.next,
            deadline: self.next_wake,
        };
        let mut probes = Vec::new();
        for (url, r) in &mut self.relays {
            if r.online
                && !r.publish_only
                && self.configured_reads.get(url) != Some(&false)
                && r.wake_probe.is_none()
                && now >= r.cooldown_until
            {
                r.wake_probe = Some(probe);
                probes.push(url.clone());
            } else if !r.online && !r.connecting {
                r.retry_at = r.retry_at.min(now);
            }
        }
        for url in probes {
            // No backlog or stream of ordinary events; EOSE or a refusal proves liveness.
            self.send(
                &url,
                json!(["REQ", probe.wire(), {"ids":["0".repeat(64)], "limit":0}]),
            );
        }
    }

    pub(super) fn answered_wake(&mut self, relay: &str, msg: &lava89_protocol::RelayMessage) {
        use lava89_protocol::RelayMessage::{Closed, Eose, Notice};
        let Some(r) = self.relays.get_mut(relay) else {
            return;
        };
        let Some(probe) = r.wake_probe else { return };
        let wire = probe.wire();
        // Queued replies to an earlier probe cannot certify this round trip.
        // A relay already at capacity may refuse the probe with a NOTICE.
        match msg {
            Eose(id)
            | Closed {
                subscription_id: id,
                ..
            } if id == &wire => {}
            Notice(reason)
                if capacity::subscription_limit(reason) || capacity::read_rate_limited(reason) => {}
            _ => return,
        }
        r.wake_probe = None;
        self.send(relay, json!(["CLOSE", wire]));
    }
}
