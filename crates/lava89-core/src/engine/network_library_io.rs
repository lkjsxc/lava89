//! Signed relay traffic and terminal library receipts.
use super::*;
use lava89_protocol::{RelayMessage, parse_nostr_event_value, parse_relay_message};
impl LibraryNetwork {
    pub fn publish(
        &mut self,
        req: String,
        value: Value,
        timeout_ms: u64,
        now: u64,
    ) -> Result<(), &'static str> {
        let payload = value.to_string().len();
        // Allow a receipt, route state and a bounded answer per destination.
        let charge = payload + self.net.relay_order.len() * 8192;
        if payload > 1024 * 1024
            || charge + self.posts.values().map(|p| p.charge).sum::<usize>()
                > self.budgets.publication_bytes
        {
            return Err("publication-limit");
        }
        let e = parse_nostr_event_value(&value, None).map_err(|_| "invalid-event")?;
        if self.verifier.verify_ref(&e).is_err() {
            return Err("invalid-signature");
        }
        if self.posts.contains_key(&e.id) {
            return Err("publication-in-progress");
        }
        if !self.net.can_stage_publication(&e.id) {
            return Err("publication-limit");
        }
        let routes: Vec<_> = self
            .net
            .relay_order
            .iter()
            .map(|url| crate::engine::publication_plan::Destination {
                url: url.clone(),
                rule: "own".into(),
                state: "pending".into(),
                reason: None,
            })
            .collect();
        self.posts.insert(
            e.id.clone(),
            Post {
                charge,
                req: req.clone(),
                deadline: now + timeout_ms.clamp(1, 300_000),
                answers: routes.iter().map(|r| (r.url.clone(), None)).collect(),
            },
        );
        self.net
            .stage_publication(req, e.clone(), routes, now, e.pubkey.clone());
        if let Some(p) = self.net.publications.get_mut(&e.id) {
            p.discovery_pending = false;
            p.recipients.clear();
        }
        self.tick(now);
        Ok(())
    }
    pub fn connected(&mut self, relay: &str, now: u64) {
        self.net.connected(relay, now);
        self.tick(now);
    }
    pub fn disconnected(&mut self, relay: &str, now: u64) {
        self.net.disconnected(relay, now);
        self.tick(now);
    }
    pub fn frame_sent(&mut self, relay: &str, text: &str, sent: bool) {
        self.net.publication_frame_sent(relay, text, sent);
    }
    pub fn message(&mut self, relay: &str, text: &str, now: u64) {
        let Some(frame) = self.verified_frame(text) else {
            return;
        };
        // End each detailed envelope at its own EOSE. Keep the page evidence
        // for siblings, but retire the wire before it can demand a signature.
        if let RelayMessage::Eose(wire) = &frame {
            for r in self.net.requests.values_mut().filter(|r| {
                r.relay == relay
                    && r.sent
                    && r.wire_id == *wire
                    && r.members
                        .iter()
                        .any(|id| self.subs.get(id).is_some_and(|s| s.detailed))
            }) {
                r.live = false;
            }
        }
        if let RelayMessage::Closed {
            subscription_id,
            message,
        } = &frame
        {
            self.query_closed(relay, subscription_id, message);
        }
        if let RelayMessage::Ok {
            event_id,
            accepted,
            message,
        } = &frame
            && !(!accepted
                && message.starts_with("auth-required:")
                && self.can_auth_write(relay, event_id))
            && self
                .net
                .publications
                .get(event_id)
                .is_some_and(|p| p.transport_confirmed.contains(relay))
            && let Some(post) = self.posts.get_mut(event_id)
        {
            let message = message.chars().take(512).collect();
            self.output.extend(post.answer(relay, *accepted, message));
        }
        if let Some(event) =
            self.net
                .message_with_transport(relay, text, now, true, |_| {}, Some(frame))
            && let Some((_, wire)) = self.net.delivery_wire.take()
        {
            self.net.confirm_page_event(relay, &event);
            self.net.observe_verified(relay, &event, now);
            self.store.insert(event.clone(), Some(relay));
            let members: BTreeSet<_> = self
                .net
                .requests
                .values()
                .filter(|r| {
                    r.relay == relay && r.wire_id == wire && matches_filter(&event, &r.filter)
                })
                .flat_map(|r| r.members.iter().cloned())
                .collect();
            for sub in members {
                self.deliver(&sub, &event);
            }
        }
        self.tick(now);
    }
    pub(super) fn emit_eose(&mut self) {
        let pending = self.subs.values().filter(|s| !s.eose).count();
        if pending == 0 {
            return;
        }
        // Borrow only budgeted owners from this turn's unanswered pages.
        let mut incomplete = BTreeSet::new();
        for request in self.net.requests.values().filter(|r| !r.page_eose) {
            for owner in &request.members {
                if self.subs.get(owner).is_none_or(|s| s.eose) {
                    continue;
                }
                // A lone blocked subscription needs no allocation.
                if pending == 1 {
                    return;
                }
                incomplete.insert(owner.as_str());
                if incomplete.len() == pending {
                    return;
                }
            }
        }
        for (sub, state) in &mut self.subs {
            if !state.eose && !incomplete.contains(sub.as_str()) {
                state.eose = true;
                self.output.push(json!({"t":"eose","sub":sub}));
            }
        }
    }
    pub fn tick(&mut self, now: u64) {
        // No app account, outbox, hydration or relay discovery.
        self.apply_declines(now);
        self.capture_auth_rejections();
        self.net.tick(now);
        self.net.drain_output();
        self.settle_queries();
        self.drive_auth(now);
        self.emit_eose();
        let finished: Vec<_> = self
            .posts
            .iter()
            .filter(|(_, p)| now >= p.deadline || p.answers.values().all(Option::is_some))
            .map(|(id, _)| id.clone())
            .collect();
        for id in finished {
            let Some(post) = self.posts.remove(&id) else {
                continue;
            };
            let answers: Vec<_> = post
                .answers
                .into_iter()
                .map(|(url, answer)| {
                    let (ok, message) = answer.unwrap_or((false, "timeout".into()));
                    json!({"url":url,"ok":ok,"message":message})
                })
                .collect();
            self.output
                .push(json!({"t":"published","req":post.req,"result":{"id":id,"relays":answers}}));
            self.net.cancel_publication(&id);
        }
        self.net.drain_output();
        self.cancel_stale_signing(now);
    }
    pub fn timer_tick(&mut self, now: u64, previous: u64) {
        self.net
            .observe_timer_gap(now.saturating_sub(previous), now);
        self.tick(now);
    }
    pub fn effects(&mut self) -> Vec<Effect> {
        self.net.drain_effects()
    }
}

impl<T> Library<T> {
    pub(super) fn verified_frame(&mut self, text: &str) -> Option<RelayMessage> {
        if text.len() > 1024 * 1024 {
            return None;
        }
        let frame = parse_relay_message(text, None).ok()?;
        // As in app ingress, only an exact resident copy (including the signature)
        // has already been verified. It still counts on this wire and subscription.
        if let RelayMessage::Event { event, .. } = &frame
            && !self
                .store
                .lease(&event.id)
                .is_some_and(|known| known.matches(event))
            && self.verifier.verify_ref(event).is_err()
        {
            return None;
        }
        Some(frame)
    }
    pub(super) fn deliver(&mut self, sub: &str, event: &NostrEvent) {
        if let Some(s) = self.subs.get_mut(sub)
            && let Some(id) = crate::store::compact::decode_id(&event.id)
            && s.seen.insert(id, self.budgets.dedup_bytes)
        {
            self.output
                .push(json!({"t":"event","sub":sub,"event":event}));
        }
    }
}
