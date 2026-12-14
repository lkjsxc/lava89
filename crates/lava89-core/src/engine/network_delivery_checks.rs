//! A counted act may reconnect for one finite ids check within its receipt window.
use super::*;
impl Network {
    pub(super) fn act_check_wanted(&self, url: &str, now: u64) -> bool {
        self.configured_reads.get(url) != Some(&false)
            && self
                .relays
                .get(url)
                .is_some_and(|s| !s.publish_only && now >= s.cooldown_until)
            && self.receipts.values().any(|r| {
                r.act_deadline.is_some_and(|end| now < end)
                    && now >= r.finished_at.saturating_add(7_000)
                    && !r.checked.contains(url)
                    && r.deliveries
                        .iter()
                        .any(|d| d.relay == url && d.state == "timeout")
            })
    }
    pub(super) fn delivery_connection_wanted(&self, url: &str, now: u64) -> bool {
        self.publications.values().any(|p| {
            p.attempted.contains(url)
                && p.deliveries.get(url).is_some_and(|s| s == "timeout")
                && p.route_deadlines.get(url).is_some_and(|(connect, ack)| {
                    now < ack.unwrap_or(*connect).saturating_add(10_000)
                })
        }) || self.receipts.values().any(|r| {
            r.checks.contains_key(url)
                || ((r.resolving_act()
                    || (now <= r.finished_at.saturating_add(10000) && !r.checked.contains(url)))
                    && r.deliveries
                        .iter()
                        .any(|d| d.relay == url && d.state == "timeout"))
        })
    }

    pub(super) fn delivery_check_counts(&self) -> BTreeMap<String, usize> {
        let mut out = BTreeMap::new();
        for r in self.receipts.values() {
            for url in r.checks.keys() {
                *out.entry(url.clone()).or_default() += 1;
            }
        }
        out
    }
    pub(super) fn check_deliveries(&mut self, now: u64) {
        let expired: Vec<_> = self
            .receipts
            .values()
            .flat_map(|r| r.checks.iter())
            .filter(|(url, (_, until))| {
                now >= *until || !self.relays.get(*url).is_some_and(|s| s.online)
            })
            .map(|(url, (wire, _))| (url.clone(), wire.clone()))
            .collect();
        for (url, wire) in expired {
            self.close_delivery_check(&url, &wire);
        }
        let mut counts: BTreeMap<String, usize> = self
            .ordinary_wires()
            .into_iter()
            .map(|(url, n)| (url.into(), n))
            .collect();
        let mut sends = Vec::new();
        for (id, r) in &mut self.receipts {
            let elapsed = now.saturating_sub(r.finished_at);
            if !r.echo_confirmation
                || elapsed < 7000
                || r.act_deadline.map_or(elapsed > 10_000, |end| now >= end)
            {
                continue;
            }
            for d in &r.deliveries {
                if d.state != "timeout" || r.checked.contains(&d.relay) {
                    continue;
                }
                let Some(relay) = self.relays.get(&d.relay).filter(|s| {
                    s.online
                        && now >= s.cooldown_until
                        && !s.publish_only
                        && self.configured_reads.get(&d.relay) != Some(&false)
                }) else {
                    continue;
                };
                let count = counts.entry(d.relay.clone()).or_default();
                if *count >= relay.slot_cap(now) {
                    continue;
                }
                *count += 1;
                self.next += 1;
                let wire = format!("delivery-{}", self.next);
                r.checked.insert(d.relay.clone());
                r.checks.insert(
                    d.relay.clone(),
                    (
                        wire.clone(),
                        now.saturating_add(5000)
                            .min(r.act_deadline.unwrap_or(u64::MAX)),
                    ),
                );
                sends.push((d.relay.clone(), json!(["REQ",wire,{"ids":[id],"limit":1}])));
            }
        }
        for (url, frame) in sends {
            self.send(&url, frame);
        }
    }
    pub(super) fn close_delivery_check(&mut self, relay: &str, wire: &str) {
        if self.release_delivery_check(relay, wire) {
            self.send(relay, json!(["CLOSE", wire]));
        }
    }
    pub(super) fn release_delivery_check(&mut self, relay: &str, wire: &str) -> bool {
        let mut closed = false;
        for r in self.receipts.values_mut() {
            if r.checks.get(relay).is_some_and(|(id, _)| id == wire) {
                r.checks.remove(relay);
                closed = true;
            }
        }
        closed
    }
    pub(super) fn delivery_event(&self, relay: &str, wire: &str, event: &NostrEvent) -> bool {
        self.receipts
            .get(&event.id)
            .is_some_and(|r| r.checks.get(relay).is_some_and(|(id, _)| id == wire))
    }
}
