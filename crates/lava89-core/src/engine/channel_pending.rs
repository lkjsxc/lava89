//! Explicit list edits own their lookup until ready or the 20-second deadline.
//! Follow and mute edits (kinds 3 and 10000) build on the held list only after this edit's read was answered by
//! every relay it went to (the account's write relays among them), or by a strict majority of three or more once FRESH_GRACE_MS has passed (Duet 52):
//! one relay finishing alone, typically a fast one holding a stale copy, never establishes freshness while
//! another relay may still hold a newer list from another device. A newer copy received meanwhile is in the
//! Store when the edit is rebuilt; an unanswered read refuses with `list-not-fresh` at the deadline.
use super::{
    Engine,
    protocol::{Action, Filters, Query, Source},
};
use lava89_protocol::NostrFilter;
/// After this long a strict majority of three or more answered relays is enough; before it, every relay.
const FRESH_GRACE_MS: u64 = 5000;
pub(super) struct Pending {
    account: String,
    action: Action,
    started: u64,
    deadline: u64,
}
impl Pending {
    fn kind(&self) -> u64 {
        match self.action {
            Action::Petname { .. } | Action::Follow { .. } => 3,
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
                            && self.network.list_read_ready(
                                &p.account,
                                p.kind(),
                                now.saturating_sub(p.started) >= FRESH_GRACE_MS,
                            )
                    } else {
                        self.store.replaceable(&p.account, p.kind()).is_some()
                            || self.network.list_loaded(&self.store, &p.account, p.kind())
                    }
            })
            .map(|(req, _)| req.clone())
            .collect::<Vec<_>>();
        if ready.is_empty() {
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
    }
}

impl super::network::Network {
    /// Whether this edit's read of `kind` was answered (asked and stored-events-ended) by every relay it went to,
    /// or, once `grace` is over, by a strict majority of three or more. One relay of two is never enough.
    pub(super) fn list_read_ready(&self, account: &str, kind: u64, grace: bool) -> bool {
        let member = format!("~list-action:{kind}:{account}");
        let (mut total, mut answered) = (0usize, 0usize);
        for r in self
            .requests
            .values()
            .filter(|r| r.members.contains(&member))
        {
            total += 1;
            answered += usize::from(r.asked && r.eose);
        }
        !self.verifying
            && total > 0
            && (answered == total || (grace && total >= 3 && answered * 2 > total))
    }
}
