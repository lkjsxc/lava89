//! Explicit list edits own their lookup until ready or the 20-second deadline.
//! Follow and mute edits (kinds 3 and 10000) build on the held list only after this edit's read was answered by
//! every relay it went to (the account's write relays among them) after the edit began (Duet 52). One relay
//! finishing alone, typically a fast one holding a stale copy, never establishes freshness while another relay may
//! still hold a newer list from another device; nor does an answer from before the edit, such as the boot read of
//! the same list, which the edit's read shares and asks again. A newer copy received meanwhile is in the Store when
//! the edit is rebuilt; a read some relay left unanswered refuses with `list-not-fresh` at the deadline.
use super::{
    Engine,
    protocol::{Action, Filters, Query, Source},
};
use lava89_protocol::NostrFilter;
pub(super) struct Pending {
    pub(super) account: String,
    action: Action,
    started: u64,
    deadline: u64,
}
impl Pending {
    pub(super) fn kind(&self) -> u64 {
        match self.action {
            Action::Petname { .. } | Action::Follow { .. } | Action::FollowMany(_) => 3,
            Action::Publish { .. } => 3, // Only a whole follow list made by an applet waits here.
            Action::Mute { .. } | Action::MutePrepared { .. } => 10000,
            Action::Pin { .. } => 10001,
            _ => 10005,
        }
    }
    /// Whether this edit waits for its read to be answered across relays rather than for the list to exist.
    fn wants_fresh(&self) -> bool {
        matches!(self.kind(), 3 | 10000)
    }
}
impl Engine {
    pub(super) fn defer_channel_action(
        &mut self,
        req: String,
        account: String,
        action: Action,
        now: u64,
    ) {
        if self.channel_pending.len() >= 64 {
            self.error(Some(req), "too-large");
            return;
        }
        self.channel_pending.insert(
            req,
            Pending {
                account,
                action,
                started: now,
                deadline: now.saturating_add(20000),
            },
        );
        self.replan(now);
        self.ask_fresh_list_reads(now);
    }
    /// Asks again every relay whose answer to a pending follow or mute edit's read predates that edit. Edits of one
    /// list share its read, so only answers older than the oldest such edit are asked again: a newer edit waits
    /// while an older one may still use them.
    fn ask_fresh_list_reads(&mut self, now: u64) {
        let mut oldest = std::collections::BTreeMap::new();
        for p in self.channel_pending.values().filter(|p| p.wants_fresh()) {
            let at = oldest
                .entry((p.account.clone(), p.kind()))
                .or_insert(p.started);
            *at = p.started.min(*at);
        }
        for ((account, kind), started) in oldest {
            self.network
                .ask_list_read_since(&account, kind, started, now);
        }
    }
    pub(super) fn channel_action_wants(&self) -> Vec<(String, NostrFilter, Query)> {
        let accounts = self
            .channel_pending
            .values()
            .map(|p| (p.account.clone(), p.kind()))
            .collect::<std::collections::BTreeSet<_>>();
        accounts
            .into_iter()
            .map(|(account, kind)| {
                (
                    format!("~list-action:{kind}:{account}"),
                    NostrFilter {
                        authors: Some(vec![account.clone()]),
                        kinds: Some(vec![kind]),
                        limit: Some(if kind == 3 { 2 } else { 1 }),
                        ..Default::default()
                    },
                    Query {
                        // A follow or mute edit is published to the account's write relays: read it back from
                        // every one of them, not only the subset the read planner would pick for the author.
                        filters: if matches!(kind, 3 | 10000) {
                            Filters {
                                relay_hints: self.account_write_relays(&account),
                                ..Default::default()
                            }
                        } else {
                            Filters::default()
                        },
                        source: match kind {
                            3 => Source::Following,
                            10000 => Source::Mutes,
                            10001 => Source::Pins,
                            _ => Source::Channels,
                        },
                        target: Some(account.clone()),
                        account: Some(account),
                    },
                )
            })
            .collect()
    }
    pub(super) fn resume_channel_actions(&mut self, now: u64) {
        let ready = self
            .channel_pending
            .iter()
            .filter(|(_, p)| {
                now >= p.deadline
                    || if p.wants_fresh() {
                        self.queue.is_empty()
                            && self
                                .network
                                .list_read_ready(&p.account, p.kind(), p.started)
                    } else {
                        self.store.replaceable(&p.account, p.kind()).is_some()
                            || self.network.list_loaded(&self.store, &p.account, p.kind())
                    }
            })
            .map(|(req, _)| req.clone())
            .collect::<Vec<_>>();
        if ready.is_empty() {
            // An answer an edit shares with one that just became ready is asked again only after that one used it.
            self.ask_fresh_list_reads(now);
            return;
        }
        for req in ready {
            let Some(pending) = self.channel_pending.remove(&req) else {
                continue;
            };
            if now >= pending.deadline {
                // A held list that could not be confirmed is not fresh; a list never seen is not loaded.
                let held = self
                    .store
                    .replaceable(&pending.account, pending.kind())
                    .is_some();
                let fresh =
                    pending.wants_fresh() && !matches!(pending.action, Action::Petname { .. });
                let code = if fresh && held {
                    "list-not-fresh"
                } else {
                    "list-not-loaded"
                };
                self.error(Some(req), code);
            } else {
                self.prepare_action(req, pending.account, pending.action, now);
            }
        }
        self.replan(now);
        self.ask_fresh_list_reads(now);
    }
}

impl super::network::Network {
    /// Whether this edit's read of `kind` was answered (sent at or after `since`, then stored-events-ended) by every
    /// relay it went to. One relay of two, or two of three, is never enough: the one left may hold the newer list.
    pub(super) fn list_read_ready(&self, account: &str, kind: u64, since: u64) -> bool {
        let member = format!("~list-action:{kind}:{account}");
        let mut requests = self
            .requests
            .values()
            .filter(|r| r.members.contains(&member))
            .peekable();
        !self.verifying
            && requests.peek().is_some()
            && requests.all(|r| r.asked && r.eose && r.sent_at >= since)
    }
    /// Re-opens this edit's read on every relay whose answer, or give-up, came from a request sent before `since`:
    /// a list read the edit joined (the account's own boot read of the same list) is not an answer to the edit.
    /// A read still in flight is left to finish; its answer is then asked again once. A relay that timed out on the
    /// edit's own read is asked again after its retry delay, until the edit's deadline.
    pub(super) fn ask_list_read_since(&mut self, account: &str, kind: u64, since: u64, now: u64) {
        let member = format!("~list-action:{kind}:{account}");
        let stale: Vec<_> = self
            .requests
            .iter()
            .filter(|(_, r)| {
                r.members.contains(&member)
                    && ((r.sent_at < since && (r.eose || r.complete))
                        || (r.complete && !r.eose && !r.sent && now >= r.ready_at))
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in stale {
            let Some(r) = self.requests.get_mut(&id) else {
                continue;
            };
            let open = r.sent.then(|| (r.relay.clone(), r.wire_id.clone()));
            r.complete = false;
            r.eose = false;
            r.page_eose = false;
            r.asked = false;
            r.ready_at = now;
            r.deadline = u64::MAX;
            r.initial_deadline = u64::MAX;
            if let Some((relay, wire)) = open {
                self.close_group(&relay, &wire);
            }
        }
    }
}
