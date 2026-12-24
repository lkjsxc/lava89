use super::*;
impl LibraryNetwork {
    pub(super) fn add_requests(&mut self, sub: &str, now: u64) {
        let filters = self.subs[sub].filters.clone();
        for relay in self.net.relay_order.clone() {
            for filter in &filters {
                self.net.next += 1;
                let id = format!("l{}", self.net.next);
                self.net.requests.insert(
                    id.clone(),
                    Request {
                        relay: relay.clone(),
                        wire_id: id,
                        purpose: "library",
                        priority: 1,
                        weight: 1,
                        filter: filter.clone(),
                        page_filter: filter.clone(),
                        shard: None,
                        cached_until: None,
                        members: BTreeSet::from([sub.to_owned()]),
                        role: "primary",
                        read_slot: false,
                        auth_failure: None,
                        verification_retry: false,
                        sent: false,
                        eose: false,
                        page_eose: false,
                        page_answered_at: None,
                        deadline: u64::MAX,
                        initial_deadline: u64::MAX,
                        last_event: None,
                        sent_at: 0,
                        first_attempt: false,
                        fair_until: 0,
                        created_at: now,
                        first_event_at: None,
                        last_rx: now,
                        complete: false,
                        live: true,
                        union_safe: false,
                        list_watch: false,
                        asked: false,
                        ready_at: now,
                        received: PageFrontier::default(),
                        page_limit: 200,
                        time_pages: None,
                        oldest: None,
                        retry_delay: 1000,
                        rotate_at: 0,
                        live_answered_at: None,
                        wire_rows: false,
                    },
                );
            }
        }
    }
}

impl Network {
    /// The library caller owns its deadline. Keep a slow answer's wire open and
    /// wait longer on each retry. Yield sooner while another read needs the slot.
    pub(in crate::engine::network) fn hold_library_reads(&mut self, now: u64) {
        let queued: BTreeSet<_> = self
            .requests
            .values()
            .filter(|r| !r.sent && !r.complete && !r.eose && now >= r.ready_at)
            .map(|r| r.relay.clone())
            .collect();
        for r in self.requests.values_mut().filter(|r| {
            r.purpose == "library" && r.sent && !r.eose && !r.complete && now >= r.deadline
        }) {
            let waits = if queued.contains(&r.relay) { 5 } else { 30 };
            let until = r
                .sent_at
                .saturating_add(r.retry_delay.saturating_mul(waits));
            r.deadline = r.deadline.max(until.min(now.saturating_add(5_000)));
        }
    }
}
