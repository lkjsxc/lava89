use super::*;
impl Network {
    pub(in crate::engine::network) fn answered_wake(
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
