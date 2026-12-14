//! A peer's relay acceptance and our own event-cache transaction are independent.
use super::*;
use network::note_outbox::{Phase, Status};

impl Engine {
    pub fn reconcile_signed_note(&mut self, status: Status) {
        let id = &status.id;
        let sent = match status.phase {
            Phase::Sent if status.accepted() => true,
            Phase::Refused | Phase::Discarded => false,
            _ => return,
        };
        let pending = self.network.note_outbox.pending(id);
        let suppressed = self.network.note_outbox.observe_discard(&status);
        let lease = if sent
            && !suppressed
            && (pending || self.network.note_outbox.committed_body(id).is_some())
        {
            self.confirmed_note_lease(id)
        } else {
            None
        };
        if !self
            .network
            .note_outbox
            .reconcile(&status, self.network.now)
        {
            if !pending && lease.is_some() {
                self.invalidate();
            }
            return;
        }
        if !sent {
            self.cancel_signed_note(id);
            return;
        }
        self.network.confirm_shared_note(id, status.deliveries);
        self.tentative_notes.remove(id);
        if let Some(lease) = lease {
            if !self.pending.activate(id)
                && !self.pending.queued(&lease)
                && !self.pending.push_lease(lease.clone())
            {
                self.network.note_outbox.defer_cache_write(id, lease);
            }
        } else {
            self.pending.cancel_reservation(id);
        }
        self.invalidate();
    }

    pub(in crate::engine) fn confirmed_note_lease(
        &mut self,
        id: &str,
    ) -> Option<crate::store::compact::Lease> {
        if let Some(lease) = self.store.lease(id) {
            return Some(lease);
        }
        let event = self
            .network
            .note_outbox
            .pending_body(id)
            .or_else(|| self.network.note_outbox.committed_body(id))?
            .clone();
        self.read_contexts.changed(&event);
        let (outcome, lease) = self.store.insert_leased(event, None);
        // Even a deleted or expired body can have a compact encoding.
        (outcome == crate::store::Inserted::New)
            .then_some(lease)
            .flatten()
    }
}
