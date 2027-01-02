use super::*;
use crate::engine::protocol::Source;
impl Engine {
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
            || (matches!(event.kind, 0 | 3 | 10000 | 10001 | 10003 | 10005 | 10030)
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
        if let Some(selection) = &pending.follow_selection
            && let Err(code) = self.check_follow_selection(&event.pubkey, selection)
        {
            return self.error(Some(req), code);
        }
        verified();
        if !self.pending.can_admit(&event)
            || (self.store.pressure_admission_paused() && event.kind != 5)
        {
            return self.error(Some(req), "storage-write-failed");
        }
        if (matches!(event.kind, 1 | 6 | 7 | 16 | 41 | 42 | 1018 | 1311)
            && !self.network.can_stage_publication(&event.id))
            || (event.kind == 1
                && (self.network.note_outbox.contains_id(&event.id)
                    || !self.network.note_outbox.admit(&event)))
        {
            return self.error(Some(req), "publication-limit");
        }
        if event.kind == 1311 && !self.chat_admissible(&req, &event) {
            return;
        }
        let (routes, author_list, default_routes) = self.plan_publication(&event);
        if event.kind == crate::engine::calendar_events::rsvp::KIND {
            return self.publish_rsvp(req, event, pending.replaceable_base_id, routes, now);
        }
        if matches!(event.kind, 6 | 7 | 16 | 41 | 42 | 1018) {
            return self.publish_public_act(req, event, routes, now);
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
        if event.kind == 1 {
            if let Err(code) = self.admit_local_note(&event) {
                self.error(Some(req), code);
                return;
            }
        } else {
            self.read_contexts.changed(&event);
            if event.kind == 3 {
                // What arrived since the last look is judged before it is replaced.
                self.see_follow_list(&event.pubkey, false, now);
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
                if event.kind != 1311 {
                    self.pending.push_lease(lease);
                } else if !self.reserve_chat(&req, lease) {
                    return;
                }
            }
        }
        if event.kind == 3 {
            self.see_follow_list(&event.pubkey, true, now);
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
        if matches!(event.kind, 10030 | 30023) {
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
