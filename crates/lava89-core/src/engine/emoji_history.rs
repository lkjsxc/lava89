//! Lazy public own-reaction history, independent of visible feed planning.
#[path = "emoji_history_picks.rs"]
mod picks;
#[path = "emoji_history_unicode.rs"]
mod unicode;
use super::{
    Engine,
    protocol::{Query, Source},
};
use crate::store::Inserted;
use lava89_protocol::{NostrEvent, NostrFilter};
pub use picks::Pick;
use std::collections::BTreeMap;

const MAX_ACCOUNTS: usize = 32;
const MAX_PENDING: usize = 8;
const MAX_WAITERS: usize = 8;
const FRESH_MS: u64 = 600_000;
const DEADLINE_MS: u64 = 8_000;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    #[serde(skip)]
    pub client: u64,
    pub req: String,
    pub account: String,
    pub picks: Vec<Pick>,
    pub refreshed_at: u64,
    pub pending: bool,
}
struct Cached {
    picks: Option<Vec<Pick>>,
    refreshed_at: u64,
}
struct Pending {
    until: u64,
    deadline: u64,
    waiters: Vec<(u64, String)>,
}
#[derive(Default)]
pub(super) struct State {
    // Public selections: at most 32 accounts, 48 picks each; oldest refresh is evicted.
    cached: BTreeMap<String, Cached>,
    // At most 8 finite reads with 8 page waiters each. Closing the last waiter drops its wants.
    pending: BTreeMap<String, Pending>,
    // One completion per pending waiter, drained each Worker pump.
    answers: Vec<Answer>,
}
fn owner(account: &str) -> String {
    format!("~emoji-history:{account}")
}

impl Engine {
    pub(super) fn note_emoji_history_publish(&mut self, event: &NostrEvent, inserted: Inserted) {
        if event.kind == 7
            && inserted == Inserted::New
            && let Some(entry) = self.emoji_history.cached.get_mut(&event.pubkey)
        {
            // Keep the relay freshness window. The next request reprojects the verified store.
            entry.picks = None;
        }
    }

    /// Always returns retained/cached choices immediately; a finite refresh arrives separately.
    pub fn ask_emoji_history(
        &mut self,
        client: u64,
        req: String,
        account: &str,
        now: u64,
    ) -> Answer {
        let valid = lava89_protocol::is_pubkey(account);
        let aggregate = || picks::aggregate(&self.store, account, now);
        let (picks, refreshed_at) = match self.emoji_history.cached.get_mut(account) {
            Some(entry) => (
                entry.picks.get_or_insert_with(aggregate).clone(),
                Some(entry.refreshed_at),
            ),
            None if valid => (aggregate(), None),
            None => (vec![], None),
        };
        let fresh = refreshed_at.is_some_and(|when| now.saturating_sub(when) < FRESH_MS);
        let mut pending = false;
        if valid && !fresh {
            if let Some(entry) = self.emoji_history.pending.get_mut(account) {
                let waiter = (client, req.clone());
                if entry.waiters.contains(&waiter) {
                    pending = true;
                } else if entry.waiters.len() < MAX_WAITERS {
                    entry.waiters.push(waiter);
                    pending = true;
                }
            } else if self.emoji_history.pending.len() < MAX_PENDING {
                self.emoji_history.pending.insert(
                    account.into(),
                    Pending {
                        until: now / 1000,
                        deadline: now.saturating_add(DEADLINE_MS),
                        waiters: vec![(client, req.clone())],
                    },
                );
                pending = true;
                self.replan(now);
            }
        }
        Answer {
            client,
            req,
            account: account.into(),
            picks,
            refreshed_at: refreshed_at.unwrap_or(0),
            pending,
        }
    }

    pub fn close_emoji_history(&mut self, client: u64, req: Option<&str>, now: u64) {
        let matches = |id: u64, key: &str| id == client && req.is_none_or(|req| req == key);
        let before = self.emoji_history.pending.len();
        self.emoji_history.pending.retain(|_, entry| {
            entry.waiters.retain(|(id, key)| !matches(*id, key));
            !entry.waiters.is_empty()
        });
        self.emoji_history
            .answers
            .retain(|answer| !matches(answer.client, &answer.req));
        if self.emoji_history.pending.len() != before {
            self.replan(now);
        }
    }

    pub fn drain_emoji_history(&mut self) -> Vec<Answer> {
        std::mem::take(&mut self.emoji_history.answers)
    }

    pub(super) fn emoji_history_wants(&self) -> Vec<(String, NostrFilter, Query)> {
        self.emoji_history
            .pending
            .iter()
            .map(|(account, entry)| {
                (
                    owner(account),
                    NostrFilter {
                        authors: Some(vec![account.clone()]),
                        kinds: Some(vec![7]),
                        until: Some(entry.until),
                        limit: Some(picks::MAX_EVENTS as u64),
                        ..Default::default()
                    },
                    // Emoji policy routes this through permitted read relays at prefetch priority.
                    Query {
                        source: Source::Emoji,
                        account: Some(account.clone()),
                        ..Default::default()
                    },
                )
            })
            .collect()
    }

    pub(super) fn settle_emoji_history(&mut self, now: u64) {
        let finished: Vec<_> = self
            .emoji_history
            .pending
            .iter()
            .filter(|(account, entry)| {
                now >= entry.deadline || self.emoji_history_finished(account)
            })
            .map(|(account, _)| account.clone())
            .collect();
        if finished.is_empty() {
            return;
        }
        for account in finished {
            let Some(entry) = self.emoji_history.pending.remove(&account) else {
                continue;
            };
            let picks = picks::aggregate(&self.store, &account, now);
            if self.emoji_history.cached.len() >= MAX_ACCOUNTS
                && !self.emoji_history.cached.contains_key(&account)
                && let Some(oldest) = self
                    .emoji_history
                    .cached
                    .iter()
                    .min_by_key(|(_, entry)| entry.refreshed_at)
                    .map(|(account, _)| account.clone())
            {
                self.emoji_history.cached.remove(&oldest);
            }
            self.emoji_history.cached.insert(
                account.clone(),
                Cached {
                    picks: Some(picks.clone()),
                    refreshed_at: now,
                },
            );
            self.emoji_history
                .answers
                .extend(entry.waiters.into_iter().map(|(client, req)| Answer {
                    client,
                    req,
                    account: account.clone(),
                    picks: picks.clone(),
                    refreshed_at: now,
                    pending: false,
                }));
        }
        self.replan(now);
    }

    fn emoji_history_finished(&self, account: &str) -> bool {
        if self.network.verifying {
            return false;
        }
        let owner = owner(account);
        let mut requests = self
            .network
            .requests
            .values()
            .filter(|request| request.members.contains(&owner))
            .peekable();
        requests.peek().is_some() && requests.all(|request| request.complete || request.eose)
    }
}
