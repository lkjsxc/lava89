//! Queue pressure revokes raw-page evidence; replay remains owned by the request.
use super::*;
impl Network {
    pub(in crate::engine) fn confirm_page_event(&mut self, relay: &str, event: &NostrEvent) {
        // The frontier entry already proves this request received the event on
        // `relay`, whatever wire it holds now. A request re-sent under a new wire
        // after its EOSE keeps that frontier; matching only the current wire left
        // an answer verified late unconfirmed, so it never entered the answered
        // ledger and the next start asked the whole count bucket again.
        for r in self.requests.values_mut().filter(|r| {
            r.relay == relay
                && r.received.contains(&event.id)
                && lava89_protocol::matches_filter(event, &r.filter)
        }) {
            r.received.confirm(&event.id, event.created_at);
        }
    }

    pub(in crate::engine) fn verification_dropped(&mut self, relay: &str, event: &NostrEvent) {
        let wires: BTreeSet<_> = self
            .requests
            .values()
            .filter(|r| {
                r.relay == relay
                    && r.sent
                    && lava89_protocol::matches_filter(event, &r.filter)
                    && (r.owns_time(None) || r.received.contains(&event.id))
            })
            .map(|r| r.wire_id.clone())
            .collect();
        for wire in wires {
            // Every member of a closed envelope must replay. State is bounded by
            // existing requests and released with the final view or read permission.
            for r in self
                .requests
                .values_mut()
                .filter(|r| r.relay == relay && r.wire_id == wire)
            {
                r.verification_retry = true;
                r.page_eose = false;
                r.eose = false;
                r.complete = false;
                r.received.clear();
                r.oldest = None;
                r.ready_at = self.now.saturating_add(r.retry_delay);
                r.retry_delay = r.retry_delay.saturating_mul(2).min(60_000);
                // Keep filter/page_filter unchanged: another route's cursor or a
                // later live watermark cannot discharge this original span.
            }
            self.close_group(relay, &wire);
            self.profiles_changed = true;
        }
    }
}
