//! A browser write can succeed on a dead socket even just after a reply.
//! Check for later inbound traffic, independently of any preceding read.
use super::*;

impl Network {
    pub(in crate::engine::network) fn recover_silent_writes(&mut self, now: u64) {
        let grace = self.soft_first_event_bound().saturating_mul(2);
        let mut reconnect = BTreeSet::new();
        let mut probe = BTreeSet::new();
        for p in self.publications.values_mut() {
            if !(p.event.kind == 1 || p.counted_act)
                || p.reported_success
                || p.recovery_only
                || now >= p.delivery_until()
            {
                continue;
            }
            for (url, sent) in &p.sent {
                let Some(r) = self.relays.get(url) else {
                    continue;
                };
                if !r.online
                    || r.last_rx > *sent
                    || now < r.cooldown_until
                    || !p.transport_confirmed.contains(url)
                    || p.silent_retry.contains(url)
                    || r.auth.writes.contains(&p.event.id)
                    || !p.deliveries.get(url).is_some_and(|s| s == "pending")
                {
                    continue;
                }
                let age = now.saturating_sub(*sent);
                let expired = r.wake_probe.is_some_and(|q| q.write_expired(now));
                let exhausted =
                    age >= grace.max(6_000) && r.wake_probe.is_none_or(|q| now >= q.deadline);
                if expired || exhausted {
                    p.silent_retry.insert(url.clone());
                    reconnect.insert(url.clone());
                } else if age >= grace
                    && grace < 6_000
                    && age.saturating_add(grace) < publications::NOTE_ACK_WAIT_MS
                {
                    probe.insert(url.clone());
                }
            }
        }
        for url in probe.difference(&reconnect) {
            self.probe_write(url, now);
        }
        for url in reconnect {
            self.disconnected(&url, now);
            if let Some(r) = self.relays.get_mut(&url) {
                r.retry_at = now;
            }
        }
    }
}
