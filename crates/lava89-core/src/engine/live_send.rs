//! A signed stream chat message is tentative until a relay takes it. It is drawn as pending,
//! its storage is only reserved, and when its publication ends with no relay accepting it and
//! no relay serving it back, it leaves the store again: a failed send never becomes history.
//! A relay's acceptance keeps the reserved history even when retention already let the message
//! go from memory. A relay copy that arrives later is an ordinary observed event.
use super::*;
use crate::store::compact::Lease;
use lava89_nips::address::Coordinate;

impl Engine {
    /// Before a signed message enters the store: its stream must still be open to its author
    /// (an account switch, mute or deletion while signing closes it). True to go on.
    pub(super) fn chat_admissible(&mut self, req: &str, event: &NostrEvent) -> bool {
        if !self.chat_room_open(&event.tags, &event.pubkey) {
            self.error(Some(req.into()), "not-found");
            return false;
        }
        if self.store.get(&event.id).is_none() {
            self.tentative_chat.insert(event.id.clone());
        }
        true
    }
    /// Whether `account` may send a message with these tags: they name exactly one stream and
    /// it is open to that account now. Every kind-1311 event is checked before it is offered to
    /// a signer, whichever action built it, and again when the signed event returns.
    pub(super) fn chat_room_open(&self, tags: &[Vec<String>], account: &str) -> bool {
        lava89_nips::live::chat_activity(tags)
            .and_then(|c| Coordinate::parse(&c).ok())
            .is_some_and(|c| super::live::chat_open(&self.store, &self.private_lists, &c, account))
    }
    /// Reserves storage for a tentative message; false (and nothing kept) when there is none.
    pub(super) fn reserve_chat(&mut self, req: &str, lease: Lease) -> bool {
        let id = lease.id_hex();
        if !self.tentative_chat.contains(&id) {
            self.pending.push_lease(lease);
            return true;
        }
        if self.pending.reserve(lease) {
            return true;
        }
        self.tentative_chat.remove(&id);
        self.store.discard_unseen_note(&id);
        self.error(Some(req.into()), "storage-write-failed");
        false
    }
    /// Settles a tentative message on its publication result; true when the store changed.
    pub(super) fn settle_chat(&mut self, output: &Output) -> bool {
        let Output::Result {
            id: Some(id),
            deliveries,
            ..
        } = output
        else {
            return false;
        };
        if !self.tentative_chat.remove(id) {
            return false;
        }
        // The receipt is the evidence; seen-on is recorded only while the message is resident.
        let mut accepted = false;
        for d in deliveries.iter().filter(|d| d.state == "accepted") {
            accepted = true;
            self.store.note_seen(id, &d.relay);
        }
        if accepted || !self.store.seen_on(id).is_empty() {
            let withdrawn = self.pending.reserved(id).is_some_and(|lease| {
                self.store.lease_expired(id, lease.expires_at)
                    || self.store.was_deleted(id, &lease.pubkey_hex())
            });
            if withdrawn {
                self.pending.cancel_reservation(id);
            } else {
                self.pending.activate(id);
            }
            self.invalidate();
            return false;
        }
        self.pending.cancel_reservation(id);
        self.store.discard_unseen_note(id)
    }
    /// Whether a chat message is this device's own send that no relay has taken yet.
    pub(crate) fn chat_pending(&self, id: &str) -> bool {
        self.tentative_chat.contains(id)
    }
}
