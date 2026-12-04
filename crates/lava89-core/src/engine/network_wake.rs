//! Browser wakes from all ports share one bounded check per open relay.
use super::*;

#[derive(Clone, Copy)]
pub(in crate::engine) struct Probe {
    id: u64,
    work_stall: bool,
    pub(super) deadline: u64,
}

impl Probe {
    fn wire(self) -> String {
        format!("wake{}", self.id)
    }
}

// One outstanding response timer per previously responsive connection.
#[derive(Default, Clone, Copy)]
pub(in crate::engine) enum ReplyWatch {
    #[default]
    Unproven,
    Answered,
    Waiting(u64),
}

impl Network {
    /// The Worker normally runs at least once a second. Wait for a prompt turn
    /// after a long gap before checking relays, since background timers may
    /// continue firing once a minute while the app is still suspended.
    pub fn observe_timer_gap(&mut self, gap_ms: u64, now: u64) {
        if gap_ms >= 5_000 {
            self.timer_paused = true;
        } else if gap_ms <= 2_000 && std::mem::take(&mut self.timer_paused) {
            self.wake_relays(now);
        }
    }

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
                && now >= r.cooldown_until
            {
                if let Some(probe) = &mut r.wake_probe {
                    if probe.work_stall {
                        probe.work_stall = false;
                        probe.deadline = self.next_wake;
                    }
                } else {
                    probes.push(url.clone());
                }
            } else if !r.online && !r.connecting {
                r.retry_at = r.retry_at.min(now);
            }
        }
        for url in probes {
            self.start_probe(&url, self.next_wake, false);
        }
    }

    fn start_probe(&mut self, url: &str, deadline: u64, work_stall: bool) {
        self.next = self.next.saturating_add(1);
        let probe = Probe {
            id: self.next,
            deadline,
            work_stall,
        };
        let Some(relay) = self.relays.get_mut(url) else {
            return;
        };
        relay.wake_probe = Some(probe);
        relay.note_read_pending |= work_stall;
        self.send(
            url,
            json!(["REQ", probe.wire(), {"ids":["0".repeat(64)], "limit":0}]),
        );
    }

    pub(super) fn probe_stalled_work(&mut self, url: &str, now: u64, grace: u64) {
        let Some(r) = self.relays.get_mut(url) else {
            return;
        };
        let ReplyWatch::Waiting(since) = r.reply_watch else {
            return;
        };
        if !r.online
            || r.wake_probe.is_some()
            || now < r.cooldown_until
            || now.saturating_sub(since) < grace
            || self.configured_reads.get(url) == Some(&false)
        {
            return;
        }
        r.reply_watch = ReplyWatch::Answered;
        // A canceled request or a settled live subscription owes no further reply.
        if self
            .requests
            .values()
            .any(|q| q.relay == url && q.sent && !q.eose)
            || self.publications.values().any(|p| p.pending_on(url, now))
        {
            self.start_probe(url, now.saturating_add(grace), true);
        }
    }

    pub(super) fn answered_wake(
        &mut self,
        relay: &str,
        msg: &lava89_protocol::RelayMessage,
        now: u64,
    ) {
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
            _ if probe.work_stall => {}
            _ => return,
        }
        r.wake_probe = None;
        if matches!(msg, Eose(id) if id == &wire) {
            self.note_read_recovered(relay, now);
        }
        self.send(relay, json!(["CLOSE", wire]));
    }
}
