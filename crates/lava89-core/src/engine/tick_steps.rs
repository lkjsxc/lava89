//! Steps of a tick that keep a signed post and a waiting signer ahead of other work.
use super::super::Engine;
impl Engine {
    /// A signed post goes onto its sockets before this turn's read plan, which can take a
    /// while once many authors and requests are open.
    pub(super) fn write_signed_first(&mut self, now: u64) {
        if !self.network.publications.is_empty() {
            self.resume_signed_notes(now);
            self.network.tick_with_store(now, Some(&self.store));
        }
    }

    /// Signing requests the signer has not answered in time fail.
    pub(super) fn expire_signing(&mut self, now: u64) {
        let expired: Vec<_> = self
            .signing
            .iter()
            .filter(|(_, s)| now >= s.deadline)
            .map(|(k, _)| k.clone())
            .collect();
        for req in expired {
            self.signing.remove(&req);
            self.error(Some(req), "signer-timeout");
        }
    }
}

impl Engine {
    pub(super) fn pressure_control(&mut self) -> Option<usize> {
        let count = self.queue.len();
        if count == 0 {
            return None;
        }
        let mut selected = None;
        for _ in 0..count.min(256) {
            let index = self.pressure_cursor % count;
            self.pressure_cursor = (index + 1) % count;
            if self
                .queue
                .get(index)
                .is_some_and(|entry| entry.event.kind == 5 && self.pending.can_admit(&entry.event))
            {
                selected = Some(index);
                break;
            }
        }
        selected
    }
}
