//! The browser grants delivery authority after checking the shared checkpoint.
use super::*;

impl Status {
    pub(in crate::engine) fn accepted(&self) -> bool {
        self.phase == Phase::Sent && self.deliveries.iter().any(|d| d.state == "accepted")
    }
}

impl NoteOutbox {
    pub(in crate::engine) fn admit(&self, event: &NostrEvent) -> bool {
        if !self.enabled {
            return true;
        }
        let bodies = self
            .entries
            .values()
            .filter(|e| e.event.is_some() || e.cache_write.is_some() || e.accepting.is_some());
        self.entries.len() < MAX_PENDING + MAX_SETTLED
            && bodies.clone().count() < MAX_PENDING
            && bodies.map(|e| e.bytes).sum::<usize>() + encoded_len(event) < MAX_BYTES
    }

    pub(in crate::engine) fn defer_cache_write(
        &mut self,
        id: &str,
        lease: crate::store::compact::Lease,
    ) {
        if let Some(e) = self.entries.get_mut(id) {
            e.cache_write = Some(lease);
        }
    }

    pub(in crate::engine) fn flush_cache_writes(
        &mut self,
        store: &crate::store::Store,
        pending: &mut crate::persistence::PendingEvents,
    ) {
        let mut released = false;
        for (id, entry) in &mut self.entries {
            if let Some(lease) = &entry.cache_write
                && (store.was_deleted(id, &entry.account)
                    || store.lease_expired(id, lease.expires_at)
                    || pending.push_lease(lease.clone()))
            {
                entry.cache_write = None;
                released = true;
            }
        }
        if released {
            checkpoint::prune(&mut self.entries, |entry| entry.dirty <= self.committed);
        }
    }

    pub(in crate::engine) fn pending_body(&self, id: &str) -> Option<&NostrEvent> {
        self.entries.get(id)?.event.as_ref()
    }

    pub(in crate::engine) fn reconcile(&mut self, status: &Status, now: u64) -> bool {
        if !self.pending(&status.id) {
            // Preserve explicit discard even when delivery evidence arrives later.
            if status.accepted()
                && let Some(e) = self.entries.get_mut(&status.id)
                && matches!(e.status.phase, Phase::Refused | Phase::Discarded)
            {
                e.status.suppress_recovery |= e.status.phase == Phase::Discarded;
                e.changed = now;
                e.status.phase = Phase::Sent;
                e.status.deliveries.clone_from(&status.deliveries);
                e.status.attempts = e.status.attempts.max(status.attempts);
                e.refused_event = None;
                e.dirty = self.committed;
                e.checkpoint = self.committed;
            }
            return false;
        }
        self.settle(&status.id, status.phase, status.deliveries.clone(), now);
        if let Some(entry) = self.entries.get_mut(&status.id) {
            entry.accepting = None; // The peer has already committed this receipt.
            entry.dirty = self.committed;
            entry.checkpoint = self.committed;
        }
        true
    }

    pub(in crate::engine) fn follow_checkpoint(&mut self, id: &str, raw: &str) -> Option<String> {
        let account = self.entries.remove(id)?.account;
        let canonical = checkpoint::decode(raw)?.pop()?.status.id;
        if !self.entries.contains_key(&canonical) && !self.restore(&account, raw) {
            return None;
        }
        Some(canonical)
    }

    /// Save these verified bodies in the same transaction as the current snapshot.
    pub fn acceptance_records(
        &self,
        store: &crate::store::Store,
    ) -> Result<Vec<crate::cache::Record>, serde_json::Error> {
        self.entries
            .values()
            .filter_map(|entry| entry.accepting.as_ref())
            .filter(|e| !store.was_deleted(&e.id, &e.pubkey) && !store.verified_expired(&e.id))
            .map(crate::cache::Record::verified)
            .collect()
    }

    pub fn forget(&mut self, account: &str) {
        self.entries.retain(|_, e| e.account != account);
    }

    pub fn require_delivery_owner(&mut self) {
        self.delivery_owners = Some(BTreeSet::new());
    }

    pub fn delivery_candidates(&self) -> Vec<(String, String)> {
        self.entries
            .values()
            .filter(|e| e.event.is_some() && e.checkpoint <= self.committed)
            .filter(|e| !self.owns_delivery(&e.status.id))
            .map(|e| (e.status.id.clone(), e.account.clone()))
            .collect()
    }

    pub fn needs_delivery_owner(&self, id: &str) -> bool {
        self.entries
            .get(id)
            .is_some_and(|e| e.event.is_some() || e.dirty > self.committed)
    }

    pub fn set_delivery_owner(&mut self, id: &str, owns: bool) {
        if let Some(owners) = &mut self.delivery_owners {
            if owns {
                owners.insert(id.to_owned());
            } else {
                owners.remove(id);
            }
        }
    }

    pub(in crate::engine) fn owns_delivery(&self, id: &str) -> bool {
        self.delivery_owners
            .as_ref()
            .is_none_or(|owners| owners.contains(id))
    }

    pub(in crate::engine) fn blocked_delivery(&self, id: &str) -> bool {
        self.pending(id) && (self.first_checkpoint_pending(id) || !self.owns_delivery(id))
    }

    pub fn durable_statuses(raw: &str) -> Option<BTreeMap<String, Status>> {
        Some(
            checkpoint::decode(raw)?
                .into_iter()
                .map(|entry| (entry.status.id.clone(), entry.status))
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{KEY, RELAY, note, route};
    use super::*;

    #[test]
    fn stale_signature_follows_the_committed_draft_identity() -> Result<(), &'static str> {
        let signer = lava89_protocol::generate_secret_key();
        let sign = |created_at| {
            lava89_protocol::finalize_event(
                &lava89_protocol::EventTemplate {
                    pubkey: None,
                    created_at,
                    kind: 1,
                    content: "same draft".into(),
                    tags: vec![],
                },
                &signer,
            )
            .map_err(|_| "fixture signature")
        };
        let first = sign(1)?;
        let second = sign(2)?;
        let mut queue = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        queue.stage(&first, Some(KEY.into()), &[], 1);
        let saved = queue.snapshot().ok_or("original checkpoint")?;
        queue.stage(&second, Some(KEY.into()), &[], 2);
        let attempted = queue.snapshot().ok_or("stale checkpoint")?;
        let update = attempted
            .rows
            .iter()
            .find(|(_, raw)| raw.contains(&second.id))
            .ok_or("candidate")?;
        let merged = merge(Some(&saved.rows[0].1), &update.1).ok_or("merge")?;
        assert_eq!(merged.redirects.len(), 1);
        let (id, raw) = &merged.redirects[0];
        assert_eq!(id, &second.id);
        assert_eq!(queue.follow_checkpoint(id, raw), Some(first.id.clone()));
        assert!(!queue.pending(id));
        assert!(queue.pending(&first.id));
        Ok(())
    }

    #[test]
    fn first_note_checkpoint_starts_the_delivery_budget() -> Result<(), &'static str> {
        let mut network = Network::default();
        network.note_outbox.enabled = true;
        let event = note()?;
        let routes = vec![route(RELAY)];
        network
            .note_outbox
            .stage(&event, Some(KEY.into()), &routes, 0);
        network.stage_publication(
            "post".into(),
            event.clone(),
            routes,
            0,
            event.pubkey.clone(),
        );
        network.tick(1);
        network.connected(RELAY, 2);
        let delayed = 65_000;
        network.tick(delayed);
        let effects = network.drain_effects();
        assert!(!effects.iter().any(|effect| matches!(
            effect, Effect::Send(_, frame) if frame.contains(&event.id)
        )));
        assert!(
            !network
                .drain_output()
                .iter()
                .any(|o| matches!(o, Output::PublishSigned { .. } | Output::Result { .. }))
        );
        let checkpoint = network.note_outbox.snapshot().ok_or("missing checkpoint")?;
        network.commit_note_checkpoint(checkpoint.revision, delayed + 1);
        assert!(network.drain_output().iter().any(|o| matches!(
            o,
            Output::PublishSigned { req, id } if req == "post" && id == &event.id
        )));
        network.connected(RELAY, delayed + 2);
        network.tick(delayed + 3);
        assert!(network.drain_effects().iter().any(|effect| matches!(
            effect, Effect::Send(_, frame) if frame.contains(&event.id)
        )));
        Ok(())
    }
}
