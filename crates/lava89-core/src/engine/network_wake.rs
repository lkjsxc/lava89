//! Browser wakes from all ports share one bounded check per open relay.
use super::*;

// Coalesce wakes from multiple tabs without waiting out the last probe's deadline.
const WAKE_COALESCE_MS: u64 = 500;
// A socket this quiet is checked when a write goes onto it.
const QUIET_WRITE_MS: u64 = 10_000;

#[derive(Clone, Copy)]
pub(in crate::engine) struct Probe {
    id: u64,
    sent_at: u64,
    work_stall: bool,
    // A write is waiting on this answer; the Worker wakes for its deadline.
    write: bool,
    pub(super) deadline: u64,
}

impl Probe {
    pub(super) fn short_foreground(self, full_grace: u64) -> bool {
        !self.work_stall && self.deadline.saturating_sub(self.sent_at) < full_grace
    }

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
    pub fn next_wake_deadline(&self) -> Option<u64> {
        self.relays
            .iter()
            .filter_map(|(url, relay)| {
                relay
                    .wake_probe
                    .filter(|probe| {
                        (!probe.work_stall || probe.write)
                            && relay.online
                            && !self.transport_blocked(url)
                    })
                    .map(|probe| probe.deadline)
            })
            .chain(self.wake_pending.then_some(self.next_wake))
            .min()
    }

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
        let thin_link = self.measured_thin_link();
        let grace = self.soft_first_event_bound().saturating_mul(2);
        self.next_wake = now.saturating_add(WAKE_COALESCE_MS);
        let mut probes = Vec::new();
        for (url, r) in &mut self.relays {
            if r.online
                && !r.publish_only
                && self.configured_reads.get(url) != Some(&false)
                && now >= r.cooldown_until
            {
                // A correlated read round trip on this socket qualifies it for
                // the shorter wait. Thin links keep full grace.
                let wait = if thin_link {
                    grace
                } else {
                    recent_rtt(r.wake_rtt, now)
                        .or_else(|| recent_rtt(r.read_rtt, now))
                        .map_or(grace, |rtt| rtt.saturating_mul(4).clamp(250, grace))
                };
                let deadline = now.saturating_add(wait);
                if let Some(probe) = &mut r.wake_probe {
                    if probe.work_stall {
                        probe.work_stall = false;
                        probe.deadline = deadline;
                    }
                } else {
                    probes.push((url.clone(), deadline));
                }
            } else if !r.online && !r.connecting {
                r.retry_at = r.retry_at.min(now);
            }
        }
        for (url, deadline) in probes {
            self.start_probe(&url, now, deadline, false);
        }
    }

    fn start_probe(&mut self, url: &str, now: u64, deadline: u64, work_stall: bool) {
        self.next = self.next.saturating_add(1);
        let probe = Probe {
            id: self.next,
            sent_at: now,
            deadline,
            work_stall,
            write: false,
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

    /// A write onto a socket that has been quiet for a while asks for proof at
    /// once: a dropped NAT mapping or a sleeping phone leaves the socket open
    /// but dead, and waiting for the write itself to stall first cost a post
    /// several more seconds before the reconnect. Any reply proves the socket.
    pub(super) fn probe_quiet_write(&mut self, url: &str, now: u64) {
        let grace = self.soft_first_event_bound().saturating_mul(2);
        let thin_link = self.measured_thin_link();
        let Some(r) = self.relays.get(url) else {
            return;
        };
        if !r.online
            || r.wake_probe.is_some()
            || now < r.cooldown_until
            || now.saturating_sub(r.last_rx) < QUIET_WRITE_MS
        {
            return;
        }
        let wait = if thin_link {
            grace
        } else {
            recent_rtt(r.wake_rtt, now)
                .or_else(|| recent_rtt(r.read_rtt, now))
                .map_or(grace, |rtt| rtt.saturating_mul(4).clamp(1_000, grace))
        };
        self.start_probe(url, now, now.saturating_add(wait), true);
        if let Some(probe) = self.relays.get_mut(url).and_then(|r| r.wake_probe.as_mut()) {
            probe.write = true;
        }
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
            self.start_probe(url, now, now.saturating_add(grace), true);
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
            let rtt = now.saturating_sub(probe.sent_at);
            let preceding = recent_rtt(r.wake_rtt, now).unwrap_or_default();
            r.wake_rtt = Some((now, rtt.max(preceding.saturating_mul(3) / 4)));
            self.note_read_recovered(relay, now);
        }
        self.send(relay, json!(["CLOSE", wire]));
    }
}

fn recent_rtt(sample: Option<(u64, u64)>, now: u64) -> Option<u64> {
    let (observed, rtt) = sample?;
    (now.saturating_sub(observed) < lifecycle::SOCKET_SILENCE_MS).then_some(rtt)
}

#[cfg(test)]
#[path = "network_wake_test.rs"]
mod tests;

#[cfg(test)]
#[path = "network_quiet_write_test.rs"]
mod quiet_write_tests;
