//! Explicit list edits own their lookup until ready or the 20-second deadline.
use super::{
    Engine,
    protocol::{Action, Query, Source},
};
use lava89_protocol::NostrFilter;
pub(super) struct Pending {
    account: String,
    action: Action,
    deadline: u64,
}
impl Pending {
    fn kind(&self) -> u64 {
        match self.action {
            Action::Petname { .. } => 3,
            Action::Pin { .. } => 10001,
            _ => 10005,
        }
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
                        source: match kind {
                            3 => Source::Following,
                            10001 => Source::Pins,
                            _ => Source::Channels,
                        },
                        target: Some(account.clone()),
                        account: Some(account),
                        ..Default::default()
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
                    || if p.kind() == 3 {
                        self.queue.is_empty() && self.network.petname_read_ready(&p.account)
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
                self.error(Some(req), "list-not-loaded");
            } else {
                self.prepare_action(req, pending.account, pending.action, now);
            }
        }
        self.replan(now);
    }
}

impl super::network::Network {
    pub(super) fn petname_read_ready(&self, account: &str) -> bool {
        let member = format!("~list-action:3:{account}");
        let mut requests = self
            .requests
            .values()
            .filter(|r| r.members.contains(&member))
            .peekable();
        !self.verifying && requests.peek().is_some() && requests.all(|r| r.asked && r.eose)
    }
}
