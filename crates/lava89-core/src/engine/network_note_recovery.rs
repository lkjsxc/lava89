//! Reuse the configured relay's transport schedule for an interrupted post.
use super::{publications::NOTE_ACK_WAIT_MS, *};
#[cfg(test)]
#[path = "network_note_recovery_test.rs"]
mod tests;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Recovery {
    Scheduled,
    Retried,
}

#[path = "network_write_progress.rs"]
mod progress;

impl Network {
    pub(super) fn accepts_late_note_ok(&self, id: &str, relay: &str) -> bool {
        self.receipts.get(id).is_some_and(|r| {
            !r.echo_confirmation
                && r.deliveries
                    .iter()
                    .any(|d| d.relay == relay && d.state == "timeout")
        })
    }

    pub(super) fn keep_note_receipts(&self, id: &str, receipt: &mut delivery::Receipt) {
        if let Some(previous) = self.receipts.get(id) {
            receipt.req.clone_from(&previous.req);
            for d in &previous.deliveries {
                if !receipt.deliveries.iter().any(|new| new.relay == d.relay) {
                    receipt.deliveries.push(d.clone());
                }
            }
        }
    }

    pub(in crate::engine) fn limit_note_to_open_route(&mut self, id: &str) {
        if let Some(p) = self.publications.get_mut(id) {
            p.recovery_only = true;
            p.discovery_pending = false;
            p.author_route_wait_until = 0;
        }
    }

    pub(super) fn note_reconnect_scheduled(&self, relay: &str, now: u64) -> bool {
        self.known.get(relay).is_some_and(|usage| usage.write)
            && self.relay_order.iter().any(|url| url == relay)
            && self.publications.iter().any(|(id, p)| {
                self.note_outbox.pending(id)
                    && now < p.delivery_until()
                    && (p.discovery_pending
                        || now < p.author_route_wait_until
                        || p.deliveries.values().any(|state| state == "pending"))
                    && p.recovery.get(relay) == Some(&Recovery::Scheduled)
            })
    }

    pub(in crate::engine) fn note_socket_ready(&self, relay: &str, now: u64) -> bool {
        self.known.get(relay).is_some_and(|usage| usage.write)
            && self
                .relays
                .get(relay)
                .is_some_and(|r| r.online && now >= r.write_cooldown_until)
    }

    pub(super) fn note_relay_reachable(&mut self, relay: &str, now: u64, read_recovered: bool) {
        if !self.note_socket_ready(relay, now) {
            return;
        }
        self.note_outbox.ready_on_relay(relay, now);
        for (id, p) in &mut self.publications {
            let recovery = p.recovery.get(relay);
            let route_deadline = p.route_deadlines.get(relay);
            let route = p.deliveries.get(relay).map(String::as_str);
            // An open callback can arrive before the tick that observes connect expiry.
            let missed_connect = route == Some("pending")
                && route_deadline.is_some_and(|(until, ack)| now >= *until && ack.is_none());
            let timed_out = route == Some("timeout")
                && (recovery == Some(&Recovery::Scheduled)
                    || (read_recovered && recovery.is_none() && route_deadline.is_some()));
            if self.note_outbox.pending(id)
                && now < p.delivery_until()
                && (missed_connect || timed_out)
            {
                p.recovery.insert(relay.into(), Recovery::Retried);
                p.sent.remove(relay);
                p.deliveries.insert(relay.into(), "pending".into());
                let until = now.saturating_add(NOTE_ACK_WAIT_MS).min(p.delivery_until());
                p.route_deadlines.insert(relay.into(), (until, Some(until)));
            }
        }
    }

    pub(in crate::engine) fn note_browser_online(&mut self, now: u64) {
        self.note_outbox.wake(now, |routes| {
            routes
                .iter()
                .all(|d| !self.relays.get(&d.url).is_some_and(|r| r.online))
        });
        let mut writers = Vec::new();
        for (url, r) in &mut self.relays {
            if r.online && self.known.get(url).is_some_and(|usage| usage.write) {
                if self.configured_reads.get(url) == Some(&false) {
                    writers.push(url.clone());
                } else {
                    r.note_read_pending = true;
                }
            }
        }
        for url in writers {
            self.note_relay_reachable(&url, now, true);
        }
    }

    pub(super) fn note_read_recovered(&mut self, relay: &str, now: u64) {
        if self
            .relays
            .get_mut(relay)
            .is_some_and(|r| std::mem::take(&mut r.note_read_pending))
        {
            self.note_relay_reachable(relay, now, true);
        }
    }
}

impl Publication {
    pub(super) fn awaits_ok(&self, relay: &str, retry: bool) -> bool {
        self.attempted.contains(relay)
            && self
                .deliveries
                .get(relay)
                .is_some_and(|s| s == "pending" || (!retry && s == "timeout"))
    }
}
