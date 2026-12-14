use super::{
    Engine,
    budget::Work,
    proof::Proof,
    scan::{Phase, Scan},
    types::*,
};
use crate::engine::wire::Output;

use super::token::Token;
pub(super) type Replies = Vec<(u64, Output)>;
#[derive(Default)]
pub struct Service {
    generation: u64,
    epoch: u64,
    current: Option<Job>,
    #[cfg(test)]
    pub(super) last: Work,
}
struct Job {
    token: Token,
    proof: Proof,
    scan: Option<Scan>,
    deadline: u64,
}
impl Service {
    pub fn start(
        &mut self,
        e: &Engine,
        account: Option<&str>,
        owner: u64,
        start: Start,
        now: u64,
    ) -> Replies {
        let mut out = vec![];
        let Some(generation) = self.generation.checked_add(1) else {
            return out;
        };
        self.generation = generation;
        let token = Token {
            owner,
            req: start.req,
            generation,
            epoch: self.epoch,
            as_of_s: now / 1000,
        };
        let query = start.query;
        let build = || {
            if token.req.is_empty() || token.req.len() > 64 {
                return Err(Error::Invalid);
            }
            if query.mode != Mode::CacheOnly {
                return Err(Error::Unsupported);
            }
            let account = account.ok_or(Error::AccountUnavailable)?;
            if self.epoch == u64::MAX {
                return Err(Error::Restricted);
            }
            if let Some(job) = &self.current {
                if job.token.owner != owner && job.scan.is_some() {
                    return Err(Error::Busy);
                }
                if job.token.owner == owner && job.token.req == token.req {
                    return Err(Error::Invalid);
                }
            }
            Proof::capture(e, account, query.cohort)
        };
        let proof = match build() {
            Ok(proof) => proof,
            Err(code) => {
                if token.req.len() <= 64 {
                    token.finish(&mut out, Outcome::Failed { code }, Coverage::default());
                }
                return out;
            }
        };
        self.retire(&mut out, Outcome::Cancelled);
        let scan = match Scan::new(e, query, &proof, token.as_of_s) {
            Ok(scan) => scan,
            Err(code) => {
                token.finish(&mut out, Outcome::Failed { code }, Coverage::default());
                return out;
            }
        };
        let scope = Scope {
            account: proof.account.clone(),
            window: query.window,
            since_s: token.as_of_s.saturating_sub(query.window.seconds()),
            until_s: token.as_of_s,
            cohort: query.cohort,
            follow_base: proof.follows.as_ref().map(crate::store::compact::encode_id),
            cohort_size: None,
            configured_read_relays: scan.coverage.configured_relays,
            algorithm_version: 1,
        };
        token.send(
            &mut out,
            1,
            Update::Started {
                scope,
                coverage: scan.coverage,
            },
        );
        self.current = Some(Job {
            token,
            proof,
            scan: Some(scan),
            deadline: now.saturating_add(2000),
        });
        out
    }

    fn retire(&mut self, out: &mut Replies, outcome: Outcome) {
        let Some(job) = self.current.take() else {
            return;
        };
        let token = job.token;
        if let Some(scan) = job.scan {
            token.finish(out, outcome, scan.coverage);
        } else {
            token.invalidate(out);
        }
    }
    pub fn cancel(&mut self, owner: u64, req: &str) -> Replies {
        let mut out = vec![];
        if self
            .current
            .as_ref()
            .is_some_and(|j| j.token.owner == owner && j.token.req == req)
        {
            self.retire(&mut out, Outcome::Cancelled);
        }
        out
    }
    pub fn detach(&mut self, owner: u64) {
        if self
            .current
            .as_ref()
            .is_some_and(|j| j.token.owner == owner)
        {
            self.current = None;
        }
    }
    pub fn revoke(&mut self) -> Replies {
        self.epoch = self.epoch.saturating_add(1);
        let mut out = vec![];
        self.retire(&mut out, partial(Reason::Invalidated));
        out
    }
    pub fn active(&self) -> bool {
        self.current.is_some()
    }
    pub fn wake_at(&self, now: u64) -> Option<u64> {
        let j = self.current.as_ref()?;
        let expiry = j.proof.expires.map(|s| s.saturating_mul(1000));
        if j.scan.is_some() {
            Some(
                now.saturating_add(4)
                    .min(j.deadline)
                    .min(expiry.unwrap_or(u64::MAX)),
            )
        } else {
            expiry
        }
    }
    pub fn validate(&mut self, e: &Engine, account: Option<&str>, now: u64) -> Replies {
        if self
            .current
            .as_ref()
            .is_some_and(|j| !j.proof.current(e, account, now))
        {
            self.revoke()
        } else {
            vec![]
        }
    }
    pub fn pump(
        &mut self,
        e: &Engine,
        account: Option<&str>,
        mut clock: impl FnMut() -> u64,
    ) -> Replies {
        let mut out = vec![];
        let Some(job) = &mut self.current else {
            return out;
        };
        let start = clock();
        if !job.proof.current(e, account, start) {
            return self.revoke();
        }
        let Some(scan) = &mut job.scan else {
            return out;
        };
        // Keep bounded serialization in its own turn after the rank walk.
        let ready = scan.phase == Phase::Ready;
        let mut work = Work::default();
        while !ready && start < job.deadline && !work.full() && clock().saturating_sub(start) < 1 {
            match scan.step(e, &mut job.proof, &mut work) {
                Ok(true) => {}
                Ok(false) => break,
                Err(code) => {
                    self.retire(&mut out, Outcome::Failed { code });
                    return out;
                }
            }
        }
        #[cfg(test)]
        {
            self.last = work;
        }
        debug_assert!(scan.scratch <= super::budget::SCRATCH);
        let result = (ready && clock() < job.deadline).then(|| scan.finish(e));
        let commit = clock();
        if !job.proof.current(e, account, commit) {
            return self.revoke();
        }
        if commit >= job.deadline {
            self.retire(&mut out, partial(Reason::Deadline));
        } else if result.is_some() && !job.proof.policy_known(e) {
            let code = Error::PolicyUnavailable;
            self.retire(&mut out, Outcome::Failed { code });
        } else if let Some((result, outcome)) = result {
            let coverage = scan.coverage;
            job.token.send(
                &mut out,
                2,
                Update::Snapshot {
                    phase: "cache",
                    result,
                    coverage,
                    outcome: outcome.clone(),
                },
            );
            job.token.finish(&mut out, outcome, coverage);
            job.scan = None;
        }
        out
    }
}
fn partial(reason: Reason) -> Outcome {
    Outcome::Partial {
        reasons: vec![reason],
    }
}
