//! Resume durable notes through the same route plan and scheduler as the first send.
use super::*;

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

    pub fn note_key_in_flight(&self, key: &str) -> bool {
        self.network.note_outbox.checkpointing_key(key)
            || self
                .signing
                .values()
                .any(|s| s.note_key.as_deref() == Some(key))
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

    pub fn retry_signed_note(&mut self, key: &str, now: u64) {
        self.network.note_outbox.retry_key(key, now);
    }

    pub fn discard_signed_note(&mut self, key: &str, now: u64) {
        if let Some(id) = self.network.note_outbox.discard(key, now) {
            self.cancel_signed_note(&id);
        } else if let Some((req, _)) = self
            .signing
            .iter()
            .find(|(_, s)| s.note_key.as_deref() == Some(key))
        {
            self.refuse_sign(req.clone(), "rejected");
        }
    }

    pub fn reconcile_signed_note(&mut self, status: network::note_outbox::Status) {
        use network::note_outbox::Phase;
        let id = &status.id;
        let sent = match status.phase {
            Phase::Sent if status.deliveries.iter().any(|d| d.state == "accepted") => true,
            Phase::Refused | Phase::Discarded => false,
            _ => return,
        };
        // Outbox and event-cache transactions are independent. A booting
        // Worker can have the verified pending body but no cached row yet.
        let body = if sent && self.store.lease(id).is_none() {
            self.network.note_outbox.pending_body(id).cloned()
        } else {
            None
        };
        if !self
            .network
            .note_outbox
            .reconcile(&status, self.network.now)
        {
            return;
        }
        if !sent {
            self.cancel_signed_note(id);
            return;
        }
        self.network.confirm_shared_note(id, status.deliveries);
        let restored = body
            .is_some_and(|event| self.insert_verified(event, None) == crate::store::Inserted::New);
        if self.tentative_notes.remove(id) {
            if self.store.lease(id).is_some() {
                self.pending.activate(id);
            } else {
                self.pending.cancel_reservation(id);
            }
        } else if restored && let Some(lease) = self.store.lease(id) {
            self.pending.push_lease(lease);
        }
        self.invalidate();
    }

    pub fn forget_signed_notes(&mut self, account: &str) {
        for id in self.network.note_outbox.pending_ids(account) {
            self.cancel_signed_note(&id);
        }
        self.network.note_outbox.forget(account);
        let signing: Vec<_> = self
            .signing
            .iter()
            .filter(|(_, s)| s.event.kind == 1 && s.event.pubkey == account)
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
            if !self.network.can_stage_publication(&id) {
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
            let routes =
                self.network
                    .note_outbox
                    .retry_routes(&id, routes, &blocked, recovered.as_deref());
            if recovered.is_some() && routes.is_empty() {
                continue;
            }
            let (_, lease) = self.store.insert_leased(event.clone(), None);
            if let Some(lease) = lease {
                self.tentative_notes.insert(id.clone());
                self.pending.reserve(lease);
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
        assert!(engine.note_key_in_flight(key));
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
        assert!(!engine.note_key_in_flight(key));
        assert!(!engine.note_key_known(&event.pubkey, key));
        assert!(engine.network.can_stage_publication(&event.id));
        assert!(engine.network.note_outbox.snapshot().is_none());
        Ok(())
    }
}
