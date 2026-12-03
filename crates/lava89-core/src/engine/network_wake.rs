//! Browser wakes from all ports share one bounded check per open relay.
use super::*;

const PROBE: &str = "wake";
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
        let mut probes = Vec::new();
        for (url, r) in &mut self.relays {
            if r.online
                && !r.publish_only
                && self.configured_reads.get(url) != Some(&false)
                && r.wake_deadline.is_none()
                && now >= r.cooldown_until
            {
                r.wake_deadline = Some(now.saturating_add(grace));
                probes.push(url.clone());
            } else if !r.online && !r.connecting {
                r.retry_at = r.retry_at.min(now);
            }
        }
        for url in probes {
            // No backlog or stream of ordinary events; EOSE or a refusal proves liveness.
            self.send(
                &url,
                json!(["REQ", PROBE, {"ids":["0".repeat(64)], "limit":0}]),
            );
        }
    }

    pub(super) fn answered_wake(&mut self, relay: &str, msg: &lava89_protocol::RelayMessage) {
        use lava89_protocol::RelayMessage::{Closed, Eose, Notice};
        // Queued data from before suspension cannot certify the new round trip.
        // A relay already at capacity may refuse the probe with a NOTICE.
        if !matches!(msg, Eose(wire) | Closed { subscription_id: wire, .. } if wire == PROBE)
            && !matches!(msg, Notice(reason) if capacity::subscription_limit(reason) || capacity::read_rate_limited(reason))
        {
            return;
        }
        if self
            .relays
            .get_mut(relay)
            .and_then(|r| r.wake_deadline.take())
            .is_some()
        {
            self.send(relay, json!(["CLOSE", PROBE]));
        }
    }
}
