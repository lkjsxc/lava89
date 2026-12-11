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
