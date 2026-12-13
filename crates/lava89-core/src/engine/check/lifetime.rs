//! At most one check per attached client. Local reads settle inline. Only
//! two GETs can remain live, below the four-owner ceiling, with no wait queue.
use super::*;
use crate::engine::{account_storage, accounts::Accounts};
use std::collections::BTreeMap;

#[derive(Default)]
pub struct Checks {
    serial: u64,
    active: BTreeMap<u64, Job>,
    // One timestamp per attached port (32). Detach releases the entry.
    admitted: BTreeMap<u64, u64>,
}

struct Job {
    req: String,
    token: u64,
    deadline: u64,
    account: String,
    lookup: https::Lookup,
}

pub struct Fetch {
    pub client: u64,
    pub token: u64,
    pub deadline: u64,
    pub url: String,
}

fn authority(accounts: &Accounts) -> Option<(&str, u64, bool)> {
    let key = accounts.active.as_deref()?;
    let entry = accounts.entries.iter().find(|a| a.pubkey == key)?;
    Some((key, entry.authority(), accounts.require_signer(key).is_ok()))
}

impl Job {
    fn rejected(self, reason: Error, now: u64) -> Reply {
        Reply::new(self.req, 2, now, Outcome::Rejected { reason })
    }
}

impl Reply {
    fn new(req: String, sequence: u32, observed_at_ms: u64, outcome: Outcome) -> Self {
        Self {
            req,
            state: State {
                sequence,
                terminal: !matches!(outcome, Outcome::Pending),
                observed_at_ms,
                outcome,
            },
        }
    }
}

impl Checks {
    pub fn start(
        &mut self,
        client: u64,
        start: Start,
        account: Option<&str>,
        engine: &Engine,
        now: u64,
    ) -> Option<(Reply, Option<Fetch>)> {
        let Start { req, query } = start;
        if self.active.get(&client).is_some_and(|job| job.req == req) {
            return None;
        }
        self.active.remove(&client);
        if req.len() > 64 || req.is_empty() {
            let reason = if req.is_empty() {
                Error::Invalid
            } else {
                Error::TooLarge
            };
            return Some((
                Reply::new(String::new(), 1, now, Outcome::Rejected { reason }),
                None,
            ));
        }
        let rejected = |reason| {
            Some((
                Reply::new(req.clone(), 1, now, Outcome::Rejected { reason }),
                None,
            ))
        };
        let Some(account) = account else {
            return rejected(Error::AccountUnavailable);
        };
        if self
            .admitted
            .get(&client)
            .is_some_and(|at| now.saturating_sub(*at) < 1000)
        {
            return rejected(Error::Busy);
        }
        self.admitted.insert(client, now);
        let reader = Reader {
            engine,
            account,
            now_ms: now,
        };
        match reader.plan(query) {
            Err(reason) => rejected(reason),
            Ok(Plan::Done(outcome)) => Some((Reply::new(req, 1, now, outcome), None)),
            Ok(Plan::Get(lookup)) => {
                if self.active.len() >= 2 {
                    return rejected(Error::Busy);
                }
                let Some(token) = self.serial.checked_add(1) else {
                    return rejected(Error::Busy);
                };
                self.serial = token;
                let deadline = now.saturating_add(10_000);
                let fetch = Fetch {
                    client,
                    token,
                    deadline,
                    url: lookup.url(),
                };
                self.active.insert(
                    client,
                    Job {
                        req: req.clone(),
                        token,
                        deadline,
                        account: account.into(),
                        lookup,
                    },
                );
                Some((Reply::new(req, 1, now, Outcome::Pending), Some(fetch)))
            }
        }
    }

    pub fn live(&self, client: u64, token: u64) -> bool {
        self.active
            .get(&client)
            .is_some_and(|job| job.token == token)
    }

    pub fn finish(
        &mut self,
        fetch: &Fetch,
        response: Result<HttpResponse, Error>,
        account: Option<&str>,
        engine: &Engine,
        now: u64,
    ) -> Option<Reply> {
        if !self.live(fetch.client, fetch.token) {
            return None;
        }
        let job = self.active.remove(&fetch.client)?;
        if account != Some(&job.account) {
            let reason = if account.is_some() {
                Error::Cancelled
            } else {
                Error::AccountUnavailable
            };
            return Some(job.rejected(reason, now));
        }
        let reader = Reader {
            engine,
            account: &job.account,
            now_ms: now,
        };
        let response = if now >= job.deadline {
            Err(Error::Timeout)
        } else {
            response
        };
        Some(Reply::new(
            job.req,
            2,
            now,
            reader.complete(job.lookup, response),
        ))
    }

    pub fn close(&mut self, client: u64, req: &str) {
        if self.active.get(&client).is_some_and(|job| job.req == req) {
            self.active.remove(&client);
        }
    }

    pub fn hide(&mut self, client: u64) {
        self.active.remove(&client);
    }

    pub fn detach(&mut self, client: u64) {
        self.hide(client);
        self.admitted.remove(&client);
    }

    /// Settle each still-owned generation before notifying clients of an account
    /// transition. Taking the owners first invalidates every outstanding token.
    pub fn reconcile(
        &mut self,
        before: &Accounts,
        after: &Accounts,
        storage: &account_storage::State,
        now: u64,
    ) -> Vec<(u64, Reply)> {
        let reason = if storage.expected().is_err() {
            Error::AccountUnavailable
        } else if authority(before) != authority(after) {
            Error::Cancelled
        } else {
            return vec![];
        };
        std::mem::take(&mut self.active)
            .into_iter()
            .map(|(client, job)| (client, job.rejected(reason, now)))
            .collect()
    }

    /// Host shutdown is silent. Never recycle tokens while callbacks may still arrive.
    pub fn reset(&mut self) {
        self.active.clear();
    }
}
