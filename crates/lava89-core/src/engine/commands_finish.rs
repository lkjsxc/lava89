use super::*;
use crate::engine::protocol::Source;
impl Engine {
    pub(super) fn edit_list(
        &self,
        e: &mut UnsignedNostrEvent,
        key: &str,
        target: String,
        value: bool,
    ) -> Result<(), &'static str> {
        // Cache absence needs successful, untruncated relay lookups as evidence.
        let previous = self.store.replaceable(&e.pubkey, e.kind);
        if previous.is_none() && !self.network.list_loaded(&self.store, &e.pubkey, e.kind) {
            return Err("list-not-loaded");
        }
        if let Some(previous) = previous {
            if !value
                && !previous.content.is_empty()
                && !(previous.kind == 3
                    && serde_json::from_str::<serde_json::Value>(&previous.content)
                        .is_ok_and(|v| v.is_object()))
                && !previous
                    .tags
                    .iter()
                    .any(|t| t.first().is_some_and(|k| k == key) && t.get(1) == Some(&target))
            {
                return Err("private-list-edit-unsupported");
            }
            e.tags = previous.tags.clone();
            e.content = previous.content.clone();
            e.created_at = e.created_at.max(previous.created_at.saturating_add(1));
        }
        if matches!(e.kind, 3 | 10005)
            && value
            && e.tags
                .iter()
                .any(|t| t.first().is_some_and(|k| k == key) && t.get(1) == Some(&target))
        {
            return Ok(());
        }
        e.tags
            .retain(|t| !(t.first().is_some_and(|s| s == key) && t.get(1) == Some(&target)));
        if value {
            e.tags.push(vec![key.into(), target]);
        }
        Ok(())
    }
    pub fn accept_signature(
        &mut self,
        req: String,
        event: Option<NostrEvent>,
        error: Option<String>,
        now: u64,
        verified: impl FnOnce(),
    ) {
        if event.is_none()
            && let Some(code @ ("signer-missing" | "cancelled")) = error.as_deref()
        {
            self.refuse_sign(req, code);
            return;
        }
        let Some(pending) = self.signing.remove(&req) else {
            self.error(Some(req), "unknown-sign-request");
            return;
        };
        let Some(event) = event else {
            self.error(Some(req), "signer-rejected");
            return;
        };
        if crate::actions::validate_signed_event(&pending.event, &event).is_err() {
            self.error(Some(req), "invalid-signer-response");
            return;
        }
        if now >= pending.deadline {
            self.error(Some(req), "signer-timeout");
            return;
        }
        use crate::engine::custom_feed::catalog;
        let stale_feed = event.kind == catalog::KIND
            && catalog::current(&self.store, &event.pubkey, &event.tags)
                .as_ref()
                .map(|current| current.id.as_str())
                != pending.replaceable_base_id.as_deref();
        let base_id = pending.replaceable_base_id.as_deref();
        let stale_emoji = crate::engine::emoji_home::stale(&self.store, &event, base_id);
        if stale_feed
            || stale_emoji
            || (matches!(event.kind, 0 | 3 | 10000 | 10001 | 10030)
                && self
                    .store
                    .replaceable(&event.pubkey, event.kind)
                    .as_ref()
                    .map(|current| current.id.as_str())
                    != pending.replaceable_base_id.as_deref())
        {
            self.error(
                Some(req),
                if event.kind == 0 {
                    "stale-profile"
                } else {
                    "stale-list"
                },
            );
            return;
        }
        if self.care_stale_list(&event.pubkey, event.kind, now / 1000) {
            return self.error(Some(req), "follow-list-newer");
        }
        verified();
        if !self.pending.can_admit(&event)
            || (self.store.pressure_admission_paused() && event.kind != 5)
        {
            self.error(Some(req), "storage-write-failed");
            return;
        }
        if (matches!(event.kind, 1 | 6 | 7 | 16) && !self.network.can_stage_publication(&event.id))
            || (event.kind == 1
                && (self.network.note_outbox.pending(&event.id)
                    || !self.network.note_outbox.admit(&event)))
        {
            self.error(Some(req), "publication-limit");
            return;
        }
        let (routes, author_list, default_routes) = self.plan_publication(&event);
        if event.kind == crate::engine::calendar_events::rsvp::KIND {
            return self.publish_rsvp(req, event, pending.replaceable_base_id, routes, now);
        }
        if matches!(event.kind, 6 | 7 | 16) {
            self.publish_public_act(req, event, routes, now);
            return;
        }
        if event.kind == 10002 {
            let entries = event
                .tags
                .iter()
                .filter(|t| t.first().is_some_and(|v| v == "r"))
                .filter_map(|t| {
                    Some(crate::engine::wire::RelayConfig {
                        url: t.get(1)?.clone(),
                        read: t.get(2).is_none_or(|v| v == "read"),
                        write: t.get(2).is_none_or(|v| v == "write"),
                        search: self.network.known.get(t.get(1)?).is_some_and(|r| r.search),
                    })
                })
                .collect();
            let _ = self.configure_relays(entries, now);
        }
        if event.kind == 5 {
            for id in lava89_protocol::tags::tag_values(&event, "e") {
                self.network.cancel_publication(&id);
            }
        }
        self.read_contexts.changed(&event);
        if event.kind == 1 && self.store.get(&event.id).is_none() {
            self.tentative_notes.insert(event.id.clone());
        }
        let (inserted, lease) = self.store.insert_leased(event.clone(), None);
        if matches!(event.kind, 0 | 3 | 10000 | 10001 | 10030 | 30030)
            && !matches!(
                inserted,
                crate::store::Inserted::New | crate::store::Inserted::Replaced
            )
        {
            self.error(Some(req), "rejected");
            return;
        }
        if let Some(lease) = lease {
            if event.kind != 1 {
                self.pending.push_lease(lease);
            } else if self.tentative_notes.contains(&event.id) && !self.pending.reserve(lease) {
                self.tentative_notes.remove(&event.id);
                self.store.discard_unseen_note(&event.id);
                self.error(Some(req), "storage-write-failed");
                return;
            }
        }
        for v in self.views.values_mut() {
            v.dirty = true;
        }
        if event.kind == 0 {
            let subs: Vec<_> = self
                .views
                .iter()
                .filter(|(_, v)| {
                    v.visible
                        && v.query.source == Source::Profile
                        && v.query.target.as_deref() == Some(&event.pubkey)
                })
                .map(|(sub, _)| sub.clone())
                .collect();
            for sub in subs {
                self.render(&sub, false);
            }
        }
        if event.kind == 1 {
            let author = event.pubkey.clone();
            let id = event.id.clone();
            let reply = lava89_protocol::reply_parent(&event).is_some()
                || lava89_protocol::reply_root(&event).is_some();
            if !self.network.note_outbox.enabled {
                self.outgoing.push(Output::PublishSigned {
                    req: req.clone(),
                    id: id.clone(),
                });
            }
            self.network
                .note_outbox
                .stage(&event, pending.note_key, &routes, now);
            self.network
                .stage_publication(req, event, routes, now, author.clone());
            self.network.track_note_routes(
                &id,
                author_list,
                default_routes,
                now,
                self.discovery_accounts.contains(&author),
            );
            let subs: Vec<_> = self
                .views
                .iter()
                .filter(|(_, v)| {
                    v.visible
                        && match v.query.source {
                            Source::Home => v.query.account.as_deref() == Some(&author),
                            Source::Profile => v.query.target.as_deref() == Some(&author),
                            Source::Thread => reply || v.query.target.as_deref() == Some(&id),
                            _ => false,
                        }
                })
                .map(|(sub, _)| sub.clone())
                .collect();
            for sub in subs {
                self.render(&sub, false);
            }
            // Socket scheduling, discovery and subscription planning run on the next tick.
            self.network.profiles_changed = true;
            return;
        }
        if event.kind == 10030 {
            self.outgoing.push(Output::PublishSigned {
                req: req.clone(),
                id: event.id.clone(),
            });
        }
        self.replan(now);
        if event.kind == 40 {
            self.start_channel_create(req, event, routes, now);
        } else {
            self.network.publish(req, event, routes, now);
        }
        self.replan(now);
    }
}
