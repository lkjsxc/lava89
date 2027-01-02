//! A local reaction, repost, channel edit, message or poll vote joins the read model once a relay accepts it.
use super::*;
use crate::engine::publication_plan::Destination;
use crate::store::Inserted;

impl Engine {
    pub(in crate::engine) fn publish_public_act(
        &mut self,
        req: String,
        event: NostrEvent,
        routes: Vec<Destination>,
        now: u64,
    ) {
        if !self
            .store
            .pack_public_act(event.clone())
            .is_some_and(|lease| self.pending.reserve(lease))
        {
            self.error(Some(req), "storage-write-failed");
            return;
        }
        let reaction = event.kind == 7;
        if !reaction {
            self.replan(now);
        }
        let id = event.id.clone();
        if !self.network.stage_counted_act(req, event, routes, now) {
            self.pending.cancel_reservation(&id);
            return;
        }
        if reaction {
            // Reactions still share the next planning pass.
            self.network.profiles_changed = true;
        } else {
            self.network.tick(now);
            self.replan(now);
        }
    }

    pub(super) fn settle_public_acts(&mut self, outputs: &[Output]) {
        let mut changed = false;
        let mut accepted = false;
        for output in outputs {
            let Output::Result {
                id: Some(id),
                error,
                deliveries,
                ..
            } = output
            else {
                continue;
            };
            let Some(lease) = self.pending.take_public_act(id) else {
                continue;
            };
            if error.is_some() {
                continue;
            }
            let Some(relay) = deliveries.iter().find(|d| d.state == "accepted") else {
                continue;
            };
            accepted = true;
            if self.store.lease(id).is_some() {
                self.store.note_seen(id, &relay.relay);
                if lease.kind == 7 {
                    self.note_emoji_history_publish(&lease.pubkey_hex());
                }
                continue;
            }
            let event = lease.materialize();
            let outcome = self
                .store
                .insert_accepted_act(&event, lease.clone(), &relay.relay);
            if outcome == Inserted::New {
                if event.kind == 7 {
                    self.note_emoji_history_publish(&event.pubkey);
                }
                self.read_contexts.changed(&event);
                self.pending.push_lease(lease);
                changed = true;
            }
        }
        if changed {
            self.invalidate();
        }
        if accepted {
            // An echo can mark a view dirty before the next scheduled render.
            // Send that update before the result clears the client's optimistic state.
            let visible = self
                .views
                .iter()
                .filter(|(_, view)| view.visible && view.dirty)
                .map(|(sub, _)| sub.clone())
                .collect::<Vec<_>>();
            for sub in visible {
                self.render(&sub, false);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};

    #[test]
    fn public_act_retention_waits_for_an_accepting_route() -> Result<(), lava89_protocol::SignError>
    {
        let mut engine = Engine::new();
        let secret = generate_secret_key();
        for (kind, state) in [
            (7, "rejected"),
            (6, "timeout"),
            (16, "accepted"),
            (41, "rejected"),
            (42, "timeout"),
            (42, "accepted"),
            (7, "accepted"),
        ] {
            let event = finalize_event(
                &EventTemplate {
                    pubkey: None,
                    created_at: 1,
                    kind,
                    tags: vec![],
                    content: state.into(),
                },
                &secret,
            )?;
            let id = event.id.clone();
            engine.publish_public_act("act".into(), event, Vec::new(), 0);
            assert!(engine.store.lease(&id).is_none());
            assert!(
                !engine
                    .pending
                    .batch()
                    .iter()
                    .any(|lease| lease.id_hex() == id)
            );
            let relay = "wss://local-acceptance.test/";
            engine.settle_public_acts(&[Output::Result {
                id: Some(id.clone()),
                req: "act".into(),
                error: None,
                deliveries: vec![protocol::Delivery {
                    relay: relay.into(),
                    state: state.into(),
                    message: None,
                }],
            }]);
            assert_eq!(engine.store.lease(&id).is_some(), state == "accepted");
            assert_eq!(
                engine
                    .pending
                    .batch()
                    .iter()
                    .any(|lease| lease.id_hex() == id),
                state == "accepted"
            );
            assert!(engine.pending.take_public_act(&id).is_none());
        }
        Ok(())
    }
}
