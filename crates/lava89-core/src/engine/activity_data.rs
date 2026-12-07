//! Finite public activity reads. The retained verified store is always the first answer.
use super::{Engine, protocol::Query};
use lava89_protocol::NostrFilter;
use std::collections::BTreeMap;

const MAX_PENDING: usize = 8;
const MAX_WAITERS: usize = 8;
const MAX_RECENT: usize = 32;
const FRESH: u64 = 60_000;
pub(super) const MAX_AUTHORS: usize = 6000;
pub(super) const MAX_EVENTS: usize = 6000;
pub(super) const LIMIT: u64 = 200;

#[path = "activity_data_types.rs"]
mod types;
pub use types::{Answer, Cursor, Request, Selection, Window};
struct Waiter {
    client: u64,
    req: String,
    request: Request,
}
struct Pending {
    selection: Selection,
    cursor: Option<Cursor>,
    filters: Vec<NostrFilter>,
    deadline: u64,
    waiters: Vec<Waiter>,
    targets: bool,
    napplet_stage: u8,
    incomplete: bool,
}
#[derive(Default)]
pub(super) struct State {
    pending: BTreeMap<String, Pending>,
    recent: BTreeMap<String, u64>,
    answers: Vec<Answer>,
    pub(super) holds: holds::Holds,
    napplet_aliases: napplet::Aliases,
}
#[path = "activity_data_holds.rs"]
mod holds;
#[path = "activity_data_napplet.rs"]
mod napplet;
#[path = "activity_data_plan.rs"]
mod plan;
pub(super) use plan::follows;
use plan::initial;
impl Engine {
    pub fn ask_activity(&mut self, client: u64, req: String, request: Request, now: u64) -> Answer {
        let waiter = Waiter {
            client,
            req,
            request,
        };
        let mut pending = false;
        if waiter.request.fetch
            && let Some(key) = waiter.request.key()
        {
            if let Some(entry) = self.activity_data.pending.get_mut(&key) {
                if entry.waiters.len() < MAX_WAITERS
                    && !entry
                        .waiters
                        .iter()
                        .any(|w| w.client == client && w.req == waiter.req)
                {
                    entry.waiters.push(Waiter {
                        client,
                        req: waiter.req.clone(),
                        request: waiter.request.clone(),
                    });
                    pending = true;
                }
            } else if self.activity_data.pending.len() < MAX_PENDING
                && self
                    .activity_data
                    .recent
                    .get(&key)
                    .is_none_or(|at| now.saturating_sub(*at) >= FRESH)
            {
                let filters = initial(
                    self,
                    &waiter.request.selection,
                    waiter.request.cursor.as_ref(),
                    now,
                );
                if !filters.is_empty() {
                    self.activity_data.pending.insert(
                        key,
                        Pending {
                            selection: waiter.request.selection.clone(),
                            cursor: waiter.request.cursor.clone(),
                            filters,
                            deadline: now.saturating_add(waiter.request.selection.deadline()),
                            waiters: vec![Waiter {
                                client,
                                req: waiter.req.clone(),
                                request: waiter.request.clone(),
                            }],
                            targets: false,
                            napplet_stage: 0,
                            incomplete: false,
                        },
                    );
                    pending = true;
                    self.replan(now);
                }
            }
        }
        self.activity_answer(&waiter, now, pending)
    }
    pub fn close_activity(&mut self, client: u64, req: Option<&str>, now: u64) {
        let matches = |id: u64, key: &str| id == client && req.is_none_or(|req| req == key);
        self.activity_data.holds.close(client, req);
        let before = self.activity_data.pending.len();
        self.activity_data.pending.retain(|_, entry| {
            entry.waiters.retain(|w| !matches(w.client, &w.req));
            !entry.waiters.is_empty()
        });
        self.activity_data
            .answers
            .retain(|a| !matches(a.client, &a.req));
        if before != self.activity_data.pending.len() {
            self.replan(now);
        }
    }
    pub fn drain_activity(&mut self) -> Vec<Answer> {
        std::mem::take(&mut self.activity_data.answers)
    }
    pub(super) fn activity_wants(&self) -> Vec<(String, NostrFilter, Query)> {
        self.activity_data
            .pending
            .iter()
            .flat_map(|(key, entry)| {
                entry
                    .filters
                    .iter()
                    .map(|f| (key.clone(), f.clone(), entry.selection.query()))
            })
            .collect()
    }
    pub(super) fn settle_activity(&mut self, now: u64) {
        let finished: Vec<_> = self
            .activity_data
            .pending
            .iter()
            .filter(|(key, entry)| {
                if now >= entry.deadline {
                    return true;
                }
                if self.network.verifying || !self.queue.is_empty() {
                    return false;
                }
                let mut requests = self
                    .network
                    .requests
                    .values()
                    .filter(|r| r.members.contains(*key))
                    .peekable();
                requests.peek().is_some()
                    && requests.all(|r| r.complete || r.eose)
                    && !plan::zap_targets(self, &entry.selection, entry.cursor.as_ref(), now)
                        .iter()
                        .any(|t| self.zaps.target_pending(&self.store, t, now / 1000))
            })
            .map(|(key, _)| key.clone())
            .collect();
        if finished.is_empty() {
            return;
        }
        for key in finished {
            let Some(mut entry) = self.activity_data.pending.remove(&key) else {
                continue;
            };
            if matches!(entry.selection, Selection::NappletPicks { .. }) {
                entry.incomplete |= now >= entry.deadline;
            }
            if let Selection::Following { account }
            | Selection::ArticlePicks { account }
            | Selection::NappletPicks { account } = &entry.selection
                && entry
                    .filters
                    .first()
                    .is_some_and(|f| f.kinds == Some(vec![3]))
                && self.store.replaceable_lease(account, 3).is_some()
            {
                let filters = initial(self, &entry.selection, entry.cursor.as_ref(), now);
                if !filters.is_empty() {
                    entry.filters = filters;
                    entry.deadline = now.saturating_add(entry.selection.deadline());
                    self.activity_data.pending.insert(key, entry);
                    continue;
                }
            }
            if let Selection::NappletPicks { account } = &entry.selection
                && let Some(filters) =
                    Self::next_napplet_stage(self, &mut entry.napplet_stage, account, now)
            {
                entry.filters = filters;
                entry.deadline = now.saturating_add(entry.selection.deadline());
                for waiter in &entry.waiters {
                    let answer = self.activity_answer(waiter, now, true);
                    self.activity_data.answers.push(answer);
                }
                self.activity_data.pending.insert(key, entry);
                continue;
            }
            if !entry.targets
                && matches!(
                    entry.selection,
                    Selection::Following { .. } | Selection::ArticlePicks { .. }
                )
            {
                let ids = super::wire::activity_rows::missing(self, &entry.waiters[0].request, now);
                if !ids.is_empty() {
                    entry.filters = ids
                        .chunks(120)
                        .map(|ids| NostrFilter {
                            ids: Some(ids.to_vec()),
                            limit: Some(ids.len() as u64),
                            ..Default::default()
                        })
                        .collect();
                    entry.targets = true;
                    entry.deadline = now.saturating_add(entry.selection.deadline());
                    self.activity_data.pending.insert(key, entry);
                    continue;
                }
            }
            if self.activity_data.recent.len() >= MAX_RECENT
                && let Some(old) = self
                    .activity_data
                    .recent
                    .iter()
                    .min_by_key(|(_, at)| *at)
                    .map(|(k, _)| k.clone())
            {
                self.activity_data.recent.remove(&old);
            }
            self.activity_data.recent.insert(key, now);
            for waiter in entry.waiters {
                let mut answer = self.activity_answer(&waiter, now, false);
                if entry.incomplete {
                    answer.failed = Some(true);
                }
                self.activity_data.answers.push(answer);
            }
        }
        self.replan(now);
    }
}
