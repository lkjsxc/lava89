//! Resume durable notes through the same route plan and scheduler as the first send.
use super::*;
#[path = "note_handoff.rs"]
mod handoff;
#[path = "note_settlement.rs"]
mod settlement;

impl Engine {
    pub fn follow_note_checkpoint(&mut self, id: &str, current: &str) {
        let canonical = self.network.note_outbox.follow_checkpoint(id, current);
        if let (Some(canonical), Some(publication)) = (canonical, self.network.publications.get(id))
        {
            self.network.output.push(Output::PublishSigned {
                req: publication.req.clone(),
                id: canonical,
            });
        }
        self.cancel_signed_note(id);
    }

    pub fn fail_note_checkpoint(&mut self, revision: u64) {
        for id in self.network.note_outbox.abandon_checkpoint(revision) {
            if let Some(publication) = self.network.publications.remove(&id) {
                // The page words this as "this device could not keep the post"; the code stays `internal`.
                self.error(Some(publication.req), "storage-write-failed");
            }
            self.cancel_signed_note(&id);
        }
    }

    pub fn note_key_in_flight(&self, account: &str, key: &str) -> bool {
        self.network.note_outbox.checkpointing_key(account, key)
            || self
                .signing
                .values()
                .any(|s| s.event.pubkey == account && s.note_key.as_deref() == Some(key))
    }

    pub fn note_key_known(&self, account: &str, key: &str) -> bool {
        self.network.note_outbox.known(account, key)
            || self
                .signing
                .values()
                .any(|s| s.event.pubkey == account && s.note_key.as_deref() == Some(key))
    }

    pub fn bind_note_key(&mut self, req: &str, key: String) {
        if let Some(s) = self.signing.get_mut(req).filter(|s| s.event.kind == 1) {
            s.note_key = Some(key);
        }
    }

    pub fn wake_note_outbox(&mut self, now: u64, online: bool) {
        if online {
            self.network.note_browser_online(now);
        } else {
            self.network.note_outbox.wake(now, |_| true);
        }
    }

    pub fn retry_signed_note(&mut self, account: &str, key: &str, now: u64) {
        self.network.note_outbox.retry_key(account, key, now);
    }

    pub fn discard_signed_note(&mut self, account: &str, key: &str, now: u64) {
        if let Some(id) = self.network.note_outbox.discard(account, key, now) {
            self.cancel_signed_note(&id);
        } else if let Some((req, _)) = self
            .signing
            .iter()
            .find(|(_, s)| s.event.pubkey == account && s.note_key.as_deref() == Some(key))
        {
            self.refuse_sign(req.clone(), "rejected");
        }
    }

    /// A removed account's notes are cancelled and every signature it still owes is refused, whatever its kind: a
    /// late reply from an extension or bunker must not store or publish a follow list or mute list after removal.
    pub fn forget_signed_notes(&mut self, account: &str) {
        for id in self.network.note_outbox.pending_ids(account) {
            self.cancel_signed_note(&id);
        }
        self.network.note_outbox.forget(account);
        let signing: Vec<_> = self
            .signing
            .iter()
            .filter(|(_, s)| s.event.pubkey == account)
            .map(|(req, _)| req.clone())
            .collect();
        for req in signing {
            self.refuse_sign(req, "signed-out");
        }
    }

    fn cancel_signed_note(&mut self, id: &str) {
        self.network.cancel_publication(id);
        if self.tentative_notes.remove(id) {
            self.pending.cancel_reservation(id);
            self.store.discard_unseen_note(id);
        }
        self.invalidate();
    }

    pub(super) fn resume_signed_notes(&mut self, now: u64) {
        for event in self.network.note_outbox.due(now) {
            let id = event.id.clone();
            if !self.network.can_stage_publication(&id)
                || (!self.tentative_notes.contains(&id) && !self.pending.can_admit(&event))
            {
                continue;
            }
            let (routes, list, defaults) = self.plan_publication(&event);
            let account = event.pubkey.clone();
            let blocked = self.note_route_policy(&account).blocked;
            let recovered = self.network.note_outbox.take_ready_relay(&id, now);
            if recovered
                .as_ref()
                .is_some_and(|url| !self.network.note_socket_ready(url, now))
            {
                continue;
            }
            // Reserve before advancing the attempt or consuming the retry deadline.
            let (outcome, lease) = self.store.insert_leased(event.clone(), None);
            if !matches!(
                outcome,
                crate::store::Inserted::New | crate::store::Inserted::Duplicate
            ) {
                self.cancel_signed_note(&id);
                continue;
            }
            if !lease.is_some_and(|lease| self.pending.reserve(lease)) {
                if outcome == crate::store::Inserted::New {
                    self.store.discard_unseen_note(&id);
                }
                continue;
            }
            self.tentative_notes.insert(id.clone());
            let routes =
                self.network
                    .note_outbox
                    .retry_routes(&id, routes, &blocked, recovered.as_deref());
            if recovered.is_some() && routes.is_empty() {
                continue;
            }
            self.network.stage_publication(
                format!("~note:{id}"),
                event,
                routes,
                now,
                account.clone(),
            );
            self.network.track_note_routes(
                &id,
                list,
                defaults,
                now,
                self.discovery_accounts.contains(&account),
            );
            if recovered.is_some() {
                self.network.limit_note_to_open_route(&id);
            }
            self.network.profiles_changed = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_note_checkpoint_releases_the_sender_and_draft_key() -> Result<(), &'static str> {
        let mut engine = Engine::new();
        engine.network.note_outbox.enabled = true;
        let event = lava89_protocol::finalize_event(
            &lava89_protocol::EventTemplate {
                pubkey: None,
                created_at: 1,
                kind: 1,
                content: "checkpoint failure".into(),
                tags: vec![],
            },
            &lava89_protocol::generate_secret_key(),
        )
        .map_err(|_| "sign fixture")?;
        let key = "f357a321-11f1-4f81-8ba1-ed44295a04b3";
        engine
            .network
            .note_outbox
            .stage(&event, Some(key.into()), &[], 1);
        engine.network.stage_publication(
            "post".into(),
            event.clone(),
            vec![],
            1,
            event.pubkey.clone(),
        );
        assert!(engine.note_key_in_flight(&event.pubkey, key));
        let checkpoint = engine
            .network
            .note_outbox
            .snapshot()
            .ok_or("missing checkpoint")?;

        engine.fail_note_checkpoint(checkpoint.revision);
        assert!(matches!(
            engine.drain().as_slice(),
            [Output::Error { req: Some(req), code }] if req == "post" && code == "storage-write-failed"
        ));
        assert!(!engine.note_key_in_flight(&event.pubkey, key));
        assert!(!engine.note_key_known(&event.pubkey, key));
        assert!(engine.network.can_stage_publication(&event.id));
        assert!(engine.network.note_outbox.snapshot().is_none());
        Ok(())
    }
}
