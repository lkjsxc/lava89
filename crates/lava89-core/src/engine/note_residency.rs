//! Only a new local insertion owns a cancellable reservation. Retrying a
//! verified resident event cannot turn a committed row back into a draft.
use super::*;
use crate::store::Inserted;

impl Engine {
    pub(in crate::engine) fn admit_local_note(
        &mut self,
        event: &NostrEvent,
    ) -> Result<(), &'static str> {
        let id = &event.id;
        if self.store.lease(id).is_none()
            && (self.store.pressure_admission_paused()
                || !self
                    .store
                    .fits_local_note(event, self.network.note_outbox.holds(self.network.now))
                || (!self.tentative_notes.contains(id) && !self.pending.can_admit(event)))
        {
            return Err("storage-write-failed");
        }
        let (outcome, lease) = self.store.insert_leased(event.clone(), None);
        let Some(lease) = lease.filter(|l| {
            matches!(outcome, Inserted::New | Inserted::Duplicate)
                && l.matches(event)
                && !self.store.lease_expired(id, l.expires_at)
                && self.store.lease(id).is_some()
        }) else {
            return Err("rejected");
        };
        if outcome == Inserted::New && !self.pending.queued(&lease) {
            if !self.pending.reserve(lease) {
                self.store.discard_unseen_note(id);
                return Err("storage-write-failed");
            }
            self.tentative_notes.insert(id.clone());
        }
        if outcome == Inserted::New {
            self.read_contexts.changed(event);
            self.invalidate();
        }
        Ok(())
    }

    // False means temporary pressure. The original signed body stays in
    // the bounded outbox and can be admitted without delivery authority.
    pub(in crate::engine) fn restore_pending_body(&mut self, id: &str) -> bool {
        let Some(event) = self.network.note_outbox.pending_body(id).cloned() else {
            return true;
        };
        match self.admit_local_note(&event) {
            Ok(()) => true,
            Err("rejected") => {
                self.network
                    .note_outbox
                    .invalidate_body(id, self.network.now);
                self.cancel_signed_note(id);
                true
            }
            Err(_) => false,
        }
    }

    /// Count pending bodies still deferred because of admission pressure.
    pub fn restore_note_bodies(&mut self) -> usize {
        let ids = self
            .network
            .note_outbox
            .holds(self.network.now)
            .filter(|id| self.network.note_outbox.pending(id) && self.store.lease(id).is_none())
            .cloned()
            .collect::<Vec<_>>();
        ids.into_iter()
            .filter(|id| !self.restore_pending_body(id))
            .count()
    }

    // Public cache reads are finite, by exact id, and never imply relay service.
    pub fn missing_recent_notes(&self) -> Vec<String> {
        self.network
            .note_outbox
            .holds(self.network.now)
            .filter(|id| {
                !self.network.note_outbox.pending(id)
                    && self.store.lease(id).is_none()
                    && !self.store.verified_deleted(id)
                    && !self.store.verified_expired(id)
            })
            .cloned()
            .collect()
    }
}
