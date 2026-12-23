use super::*;
impl Network {
    /// Relays connected, and relays lava89 is trying to use: connected, connecting
    /// or failed. One nothing has asked for yet is neither, so a page that reads
    /// nothing (Welcome) does not report an outage.
    pub fn reach(&self) -> (usize, usize) {
        let tried = |r: &&Relay| r.online || r.connecting || r.failures > 0;
        (
            self.relays.values().filter(|r| r.online).count(),
            self.relays.values().filter(tried).count(),
        )
    }

    /// A new logical Open observes the current requests afresh, without restarting them.
    pub(in crate::engine) fn reset_observation(&mut self, sub: &str) {
        self.reported.remove(sub);
        self.read_starts.remove(sub);
        self.output
            .retain(|out| !matches!(out, Output::Status { sub: old, .. } if old == sub));
    }
    pub fn drain_effects(&mut self) -> Vec<Effect> {
        std::mem::take(&mut self.effects)
    }
    pub fn drain_output(&mut self) -> Vec<Output> {
        std::mem::take(&mut self.output)
    }
    pub fn stats(&self) -> Value {
        let wires = self.open_wires();
        json!(self.relays.iter().map(|(url,r)|json!({"url":url,"online":r.online,
        "lastRx":r.last_rx,"received":r.received,"useful":r.useful,"sent":r.sent,"failures":r.failures,
        "nip11":r.nip11,"maxReqs":r.slot_cap(self.now),"latencyMs":r.latency_ms,
        "firstEventMs":r.first_event_ms,"requestUses":r.request_uses,"readTimeouts":r.timeouts,
        "score":r.quality_weight(self.now),
        "pages":self.requests.values().filter(|q|q.relay==*url && q.filter.kinds.as_deref()==Some(&[1,6])).take(256).map(|q|json!({"until":q.filter.until,"received":q.received.len(),"pageLimit":q.page_limit,"pageEose":q.page_eose,"complete":q.complete,"sent":q.sent,"oldest":q.oldest})).collect::<Vec<_>>(),
        "activeReqs":wires.get(url.as_str()).copied().unwrap_or(0)})).collect::<Vec<_>>())
    }
}

impl Network {
    pub(super) fn clear_last_fetch(&mut self) {
        if let Some(receipt) = self.last_fetch.take() {
            self.observed_receipt(
                Some(receipt),
                super::super::fetch_records::Outcome::Unknown,
                None,
                false,
            );
        }
    }
}

#[cfg(test)]
#[path = "network_reach_test.rs"]
mod reach_tests;
