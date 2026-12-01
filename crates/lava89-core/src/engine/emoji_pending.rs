//! A public emoji-list edit first refreshes every selected write route. After 8 seconds it proceeds from the
//! routes that answered; it fails only when none answered within 12 seconds.
use super::{
    Engine,
    protocol::{Action, Filters, Query, Source},
};
use lava89_protocol::NostrFilter;
use std::collections::BTreeSet;

/// Every route may answer before this; afterwards the answered routes suffice.
const WAIT: u64 = 8_000;
/// With no answered route by then, the edit fails without signing.
const LIMIT: u64 = 12_000;

pub(super) struct Pending {
    pub(super) account: String,
    action: Action,
    routes: Vec<String>,
    started: u64,
}
impl Engine {
    pub(super) fn start_emoji_edit(
        &mut self,
        req: String,
        account: String,
        action: Action,
        now: u64,
    ) {
        if !lava89_protocol::is_pubkey(&account) {
            self.error(Some(req), "invalid-account");
            return;
        }
        if self.emoji_pending.len() >= 64
            || self.emoji_pending.contains_key(&req)
            || self.signing.contains_key(&req)
            || self.channel_pending.contains_key(&req)
        {
            self.error(Some(req), "action-limit-or-duplicate");
            return;
        }
        if self
            .emoji_pending
            .values()
            .any(|pending| pending.account == account)
            || self
                .signing
                .values()
                .any(|pending| pending.event.pubkey == account && pending.event.kind == 10030)
        {
            self.error(Some(req), "list-edit-pending");
            return;
        }
        if let Action::EmojiEdit { change, .. } = &action
            && let Err(code) = change.tag()
        {
            self.error(Some(req), code);
            return;
        }
        let routes: Vec<_> = self
            .account_relays(&account)
            .map(|(_, routes)| routes)
            .unwrap_or_else(|| self.network.known.values().cloned().collect())
            .into_iter()
            .filter(|route| route.write)
            .map(|route| route.url)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .take(64)
            .collect();
        if routes.is_empty() {
            self.error(Some(req), "no-write-relays");
            return;
        }
        // A prior picker's completed read cannot stand in for the edit's new observation.
        let old: Vec<_> = self
            .network
            .requests
            .iter()
            .filter(|(_, request)| {
                request.page_filter.kinds.as_deref() == Some(&[10030])
                    && request.page_filter.authors.as_deref()
                        == Some(std::slice::from_ref(&account))
            })
            .map(|(id, request)| (id.clone(), request.relay.clone(), request.wire_id.clone()))
            .collect();
        for (id, relay, wire) in old {
            self.network.close_group(&relay, &wire);
            self.network.requests.remove(&id);
        }
        self.emoji_pending.insert(
            req,
            Pending {
                account,
                action,
                routes,
                started: now,
            },
        );
        self.replan(now);
    }
    pub(super) fn emoji_edit_wants(&self) -> Vec<(String, NostrFilter, Query)> {
        self.emoji_pending
            .iter()
            .flat_map(|(req, pending)| {
                pending.routes.iter().map(move |relay| {
                    (
                        format!("~emoji-edit:{req}"),
                        NostrFilter {
                            authors: Some(vec![pending.account.clone()]),
                            kinds: Some(vec![10030]),
                            limit: Some(1),
                            ..Default::default()
                        },
                        Query {
                            source: Source::Relay,
                            target: Some(relay.clone()),
                            account: Some(pending.account.clone()),
                            filters: Filters {
                                relay_hints: vec![relay.clone()],
                                ..Default::default()
                            },
                        },
                    )
                })
            })
            .collect()
    }
    /// Routes whose refresh completed with verified evidence.
    fn emoji_edit_answered(&self, req: &str, pending: &Pending) -> usize {
        let owner = format!("~emoji-edit:{req}");
        pending
            .routes
            .iter()
            .filter(|relay| {
                self.network.requests.values().any(|request| {
                    request.relay == **relay
                        && request.members.contains(&owner)
                        && request.asked
                        && request.eose
                        && !request.verification_retry
                        && request.received.verified()
                })
            })
            .count()
    }
    fn emoji_edit_settled(&self) -> bool {
        !self.network.verifying && self.queue.is_empty()
    }
    fn emoji_edit_ready(&self, req: &str, pending: &Pending, now: u64) -> bool {
        if !self.emoji_edit_settled() {
            return false;
        }
        let answered = self.emoji_edit_answered(req, pending);
        answered == pending.routes.len()
            || (answered > 0 && now >= pending.started.saturating_add(WAIT))
    }
    pub(super) fn resume_emoji_edits(&mut self, now: u64) {
        let expired = |pending: &Pending| now >= pending.started.saturating_add(LIMIT);
        let ready: Vec<_> = self
            .emoji_pending
            .iter()
            .filter(|(req, pending)| expired(pending) || self.emoji_edit_ready(req, pending, now))
            .map(|(req, _)| req.clone())
            .collect();
        if ready.is_empty() {
            return;
        }
        for req in ready {
            let Some(pending) = self.emoji_pending.get(&req) else {
                continue;
            };
            let proceed = self.emoji_edit_ready(&req, pending, now);
            let Some(pending) = self.emoji_pending.remove(&req) else {
                continue;
            };
            if proceed {
                self.prepare_action(req, pending.account, pending.action, now);
            } else {
                self.error(Some(req), "list-not-loaded");
            }
        }
        self.replan(now);
    }
}
