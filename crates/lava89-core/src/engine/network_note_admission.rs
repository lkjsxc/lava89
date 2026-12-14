//! Re-read the canonical identity under the cross-Worker draft lock.
use super::*;
use crate::engine::Engine;

impl NoteOutbox {
    pub(crate) fn status_owner(&self, id: &str) -> Option<&str> {
        self.entries.get(id).map(|e| e.account.as_str())
    }

    pub(crate) fn status_committed(&self, id: &str) -> bool {
        self.entries
            .get(id)
            .is_some_and(|e| e.dirty <= self.committed)
    }
}

impl Engine {
    pub fn admit_note_draft(
        &mut self,
        account: &str,
        key: &str,
        raw: Option<&str>,
    ) -> Result<Option<String>, &'static str> {
        let outbox = &mut self.network.note_outbox;
        if !outbox.enabled || !valid_key(key) {
            return Err("rejected");
        }
        let bad = "storage-write-failed";
        let rows = checkpoint::decode(raw.unwrap_or("[]")).ok_or(bad)?;
        if rows.iter().any(|row| row.account != account) {
            return Err(bad);
        }
        let Some(row) = rows.into_iter().find(|e| e.status.key == key) else {
            // A missing durable row cannot authorize a second local signature.
            if outbox.known(account, key) {
                return Err(bad);
            }
            return Ok(None);
        };
        let id = row.status.id.clone();
        if let Some(local) = outbox.entries.get(&id) {
            if local.account != account || local.status.key != key {
                return Err(bad);
            }
            // A pending transaction must merge its own writes. Never replace
            // an active delivery's route state.
            if local.dirty > outbox.committed || (local.event.is_some() && row.event.is_some()) {
                return Ok(Some(id));
            }
            // A peer receipt settles like a relay answer: it never demotes a proven
            // acceptance, keeps a retained body for a late OK and observes a discard.
            if local.event.is_some() || local.status.accepted() || row.status.accepted() {
                self.reconcile_signed_note(row.status);
                return Ok(Some(id));
            }
            // An observed tombstone outlives any stale pending or refused row.
            if local.status.discarded() {
                return Ok(Some(id));
            }
        } else if outbox.known(account, key) {
            return Err(bad);
        }
        // A durable terminal can evolve, e.g. another writer observed OK
        // after our refusal. Revalidate it just as at boot, including retries.
        let snapshot = serde_json::to_string(&[row]).map_err(|_| bad)?;
        if !outbox.restore(account, &snapshot) || !outbox.known(account, key) {
            return Err(bad);
        }
        // Pressure leaves the verified body in the outbox for restore_note_bodies.
        self.restore_pending_body(&id);
        Ok(Some(id))
    }
}

#[cfg(test)]
#[path = "network_note_admission_test.rs"]
mod tombstone_tests;

#[cfg(test)]
mod tests {
    use super::super::tests::{KEY, RELAY, note, route};
    use super::*;

    #[test]
    fn admission_observes_a_checkpoint_committed_after_boot() -> Result<(), &'static str> {
        let mut old = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        let mut successor = Engine::new();
        successor.network.note_outbox.enabled = true;
        let event = note()?;
        let owner = &event.pubkey;
        assert_eq!(successor.admit_note_draft(owner, KEY, None)?, None);
        old.stage(&event, Some(KEY.into()), &[route(RELAY)], 1);
        let checkpoint = old.snapshot().ok_or("snapshot")?;
        let raw = &checkpoint.rows[0].1;
        assert!(successor.admit_note_draft(owner, KEY, Some("bad")).is_err());
        assert!(successor.admit_note_draft("other", KEY, Some(raw)).is_err());
        assert_eq!(
            successor.admit_note_draft(owner, KEY, Some(raw))?,
            Some(event.id.clone())
        );
        assert!(successor.network.note_outbox.pending(&event.id));
        assert!(
            successor
                .store
                .lease(&event.id)
                .is_some_and(|l| l.matches(&event))
        );
        assert!(successor.admit_note_draft(owner, KEY, None).is_err());
        assert_eq!(
            successor.admit_note_draft(owner, KEY, Some(raw))?,
            Some(event.id)
        );
        Ok(())
    }

    #[test]
    fn admission_observes_peer_acceptance_after_pending_restore() -> Result<(), &'static str> {
        let event = note()?;
        let owner = &event.pubkey;
        let id = &event.id;
        let mut writer = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        writer.stage(&event, Some(KEY.into()), &[route(RELAY)], 1);
        let checkpoint = writer.snapshot().ok_or("pending")?;
        let mut stale = Engine::new();
        let local = &mut stale.network.note_outbox;
        local.enabled = true;
        assert!(local.restore(owner, &checkpoint.rows[0].1));
        assert!(local.pending(id));
        writer.accepted(
            id,
            &[Delivery {
                relay: RELAY.into(),
                state: "accepted".into(),
                message: None,
            }],
            3,
        );
        let peer = writer.snapshot().ok_or("accepted")?;
        let raw = Some(peer.rows[0].1.as_str());
        assert_eq!(stale.admit_note_draft(owner, KEY, raw)?.as_ref(), Some(id));
        let local = &stale.network.note_outbox;
        assert!(!local.pending(id));
        assert!(local.status_committed(id));
        assert!(local.entries[id].status.accepted());
        assert!(local.due(u64::MAX).is_empty());
        assert!(stale.store.lease(id).is_some_and(|l| l.matches(&event)));
        Ok(())
    }

    #[test]
    fn admission_observes_peer_acceptance_after_committed_refusal() -> Result<(), &'static str> {
        let event = note()?;
        let owner = &event.pubkey;
        let id = &event.id;
        let mut writer = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        writer.stage(&event, Some(KEY.into()), &[route(RELAY)], 1);
        let mut stale = Engine::new();
        let local = &mut stale.network.note_outbox;
        local.enabled = true;
        local.stage(&event, Some(KEY.into()), &[route(RELAY)], 1);
        let refusal = [Delivery {
            relay: RELAY.into(),
            state: "rejected".into(),
            message: Some("blocked: fixture".into()),
        }];
        local.finished(id, &refusal, &refusal, false, 2);
        let pending = local.snapshot().ok_or("local")?;
        assert!(local.entries[id].status.phase == Phase::Refused);
        writer.accepted(
            id,
            &[Delivery {
                relay: RELAY.into(),
                state: "accepted".into(),
                message: None,
            }],
            3,
        );
        let peer = writer.snapshot().ok_or("remote")?;
        let raw = Some(peer.rows[0].1.as_str());
        assert_eq!(stale.admit_note_draft(owner, KEY, raw)?.as_ref(), Some(id));
        let local = &mut stale.network.note_outbox;
        assert!(!local.status_committed(id));
        assert!(local.entries[id].status.phase == Phase::Refused);
        local.committed(pending.revision);
        assert_eq!(stale.admit_note_draft(owner, KEY, raw)?.as_ref(), Some(id));
        let local = &stale.network.note_outbox;
        assert!(local.status_committed(id));
        assert!(local.entries[id].status.accepted());
        assert!(!local.statuses(&[KEY.into()])[0].retry_ready);
        assert!(local.snapshot().is_none());
        assert!(stale.store.lease(id).is_some_and(|l| l.matches(&event)));
        Ok(())
    }

    #[test]
    fn admission_observes_discard_with_peer_acceptance_in_either_order() -> Result<(), &'static str>
    {
        let event = note()?;
        let owner = &event.pubkey;
        let id = &event.id;
        let mut writer = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        writer.stage(&event, Some(KEY.into()), &[route(RELAY)], 1);
        let mut discarded = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        discarded.stage(&event, Some(KEY.into()), &[route(RELAY)], 1);
        discarded.discard_id(id, 2);
        let discarded = discarded.snapshot().ok_or("discarded")?;
        writer.accepted(
            id,
            &[Delivery {
                relay: RELAY.into(),
                state: "accepted".into(),
                message: None,
            }],
            3,
        );
        let sent = writer.snapshot().ok_or("sent")?;
        for (prior, peer) in [(&discarded, &sent), (&sent, &discarded)] {
            let mut stale = Engine::new();
            let local = &mut stale.network.note_outbox;
            local.enabled = true;
            assert!(local.restore(owner, &prior.rows[0].1));
            let raw = Some(peer.rows[0].1.as_str());
            assert_eq!(stale.admit_note_draft(owner, KEY, raw)?.as_ref(), Some(id));
            let receipt = &stale.network.note_outbox.entries[id].status;
            assert!(receipt.accepted());
            assert!(receipt.discarded());
            assert!(stale.store.lease(id).is_none());
            assert!(stale.missing_recent_notes().is_empty());
        }
        Ok(())
    }
}
