use super::{
    Engine,
    budget::*,
    policy::{Candidate, Policy},
    proof::Proof,
    rank::Rank,
    terms,
    types::*,
    votes::Votes,
};
use crate::store::compact::OrderKey;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Phase {
    Prepare,
    Notes,
    Acts,
    Rank,
    Ready,
}

pub(super) struct Scan {
    pub coverage: Coverage,
    pub phase: Phase,
    since: u64,
    until: u64,
    revision: (u64, u64),
    cursor: Option<OrderKey>,
    pass_visits: u32,
    sources: u64,
    policy: Policy,
    pending: Option<Candidate>,
    votes: Votes,
    rank: Rank,
    pub scratch: usize,
}
impl Scan {
    pub fn new(engine: &Engine, query: Query, proof: &Proof, until: u64) -> Result<Self, Error> {
        let store = &engine.store;
        let follows = proof
            .follows
            .and_then(|_| store.replaceable_lease(&proof.account, 3))
            .map_or(0, |e| e.tags.iter().len());
        let (votes, scratch) = Votes::reserve(follows)?;
        Ok(Self {
            coverage: Coverage {
                configured_relays: proof.reads.len() as u16,
                ..Coverage::default()
            },
            phase: Phase::Prepare,
            since: until.saturating_sub(query.window.seconds()),
            until,
            revision: (store.revision(), store.source_revision),
            cursor: None,
            pass_visits: 0,
            sources: 0,
            policy: Policy::default(),
            pending: None,
            votes,
            rank: Rank::default(),
            scratch,
        })
    }

    // One bounded unit. Yield on exhausted byte/operation quota even when a
    // candidate is only half checked. The owned copy is discarded on revocation.
    pub fn step(&mut self, e: &Engine, proof: &mut Proof, work: &mut Work) -> Result<bool, Error> {
        match self.phase {
            Phase::Prepare => {
                let before = work.operations;
                if !self.policy.prepare(e, proof, work)? {
                    return Ok(before != work.operations);
                }
                self.coverage.cohort_size = self.policy.follows.as_ref().map(|s| s.len() as u32);
                self.phase = if proof.reads.is_empty() || self.coverage.cohort_size == Some(0) {
                    Phase::Ready
                } else {
                    Phase::Notes
                };
            }
            Phase::Notes | Phase::Acts => {
                if self.pending.is_some() {
                    return Ok(self.admit(proof, work));
                }
                if work.bytes > BYTES - 8192 {
                    return Ok(false);
                }
                self.visit(e, proof, work);
            }
            Phase::Rank => {
                work.operations += 1;
                if self.rank.step(&self.votes) {
                    self.phase = Phase::Ready;
                }
            }
            Phase::Ready => return Ok(false),
        }
        Ok(true)
    }

    // Notes may use the shared visit bound less the act reservation; acts get
    // the rest. A pass is truncated only when its walk really has more entries.
    fn visit(&mut self, e: &Engine, proof: &Proof, work: &mut Work) {
        let c = &mut self.coverage;
        let limit = if self.phase == Phase::Notes {
            VISITS - ACT_VISITS
        } else {
            VISITS - c.index_visits + self.pass_visits
        };
        let next = e.store.sample_next(self.since, self.until, self.cursor);
        let Some(event) = next.filter(|_| self.pass_visits < limit) else {
            if next.is_some() {
                c.resource_omitted += 1;
            }
            self.cursor = None;
            self.pass_visits = 0;
            self.phase = if self.phase == Phase::Notes {
                Phase::Acts
            } else {
                Phase::Rank
            };
            return;
        };
        work.visits += 1;
        c.index_visits += 1;
        self.pass_visits += 1;
        self.cursor = Some(event.order);
        let kind = event.kind;
        if !matches!((self.phase, kind), (Phase::Notes, 1) | (Phase::Acts, 6 | 7))
            || !self.policy.allows(event.pubkey())
        {
            return;
        }
        let sources = e.store.sample_sources(event.id(), &proof.reads);
        if sources == 0 {
            c.no_source_evidence += 1;
            return;
        }
        let bytes = event.wire_bytes;
        if bytes > 8192
            || event.content.len() > 4096
            || event.tags.iter().len() > 64
            || event.tags.iter().map(<[_]>::len).sum::<usize>() > 128
        {
            c.oversized += 1;
            return;
        }
        work.checks += 1;
        work.bytes += bytes;
        let id = event.id_hex();
        if e.tentative_notes.contains(&id)
            || e.store.reader_deleted(&proof.account, &id)
            || !e.store.sample_visible(&id, &event.pubkey_hex())
            || e.store.lease_expired(&id, event.expires_at)
        {
            return;
        }
        self.pending = Some(Candidate::new(
            event.to_nostr(),
            sources,
            event.expires_at,
            bytes,
        ));
    }

    fn admit(&mut self, proof: &mut Proof, work: &mut Work) -> bool {
        let Some(candidate) = self.pending.as_mut() else {
            return true;
        };
        let Some(hidden) = self.policy.hidden(candidate, work) else {
            return false;
        };
        if hidden {
            self.pending = None;
            return true;
        }
        let note = candidate.body.kind == 1;
        let c = &mut self.coverage;
        let accepted = if note {
            // After mute rules: a muted note changes no published count.
            if self.votes.author_full(&candidate.body.pubkey) {
                c.author_capped += 1;
                false
            } else if self.votes.notes.len() == NOTES {
                c.resource_omitted += 1;
                false
            } else {
                match terms::extract(&candidate.body, &mut work.operations) {
                    Err(()) => return false,
                    Ok(Some(mut keys)) => {
                        keys.retain(|(_, key)| !self.policy.suppressed.contains(key));
                        self.votes.note(&candidate.body, keys, c, work);
                        true
                    }
                    Ok(None) => {
                        c.resource_omitted += 1;
                        false
                    }
                }
            }
        } else {
            if candidate.body.kind == 7 {
                c.scoped_reactions += 1;
            } else {
                c.scoped_reposts += 1;
            }
            work.operations += 1;
            self.votes.act(&candidate.body, c)
        };
        c.scoped_notes += u32::from(note);
        if accepted {
            self.sources |= candidate.sources;
            c.source_relays = self.sources.count_ones() as u16;
            if let Some(at) = candidate.expires {
                proof.expires = Some(proof.expires.map_or(at, |old| old.min(at)));
            }
        }
        self.pending = None;
        true
    }

    pub fn finish(&mut self, e: &Engine) -> (Snapshot, Outcome) {
        let result = self.rank.snapshot(&self.votes, &mut self.coverage);
        let mut reasons = vec![];
        if self.coverage.oversized != 0 {
            reasons.push(Reason::Oversize);
        }
        if self.coverage.resource_omitted != 0 {
            reasons.push(Reason::Budget);
        }
        if self.revision != (e.store.revision(), e.store.source_revision) {
            reasons.push(Reason::ConcurrentChange);
        }
        let outcome = if reasons.is_empty() {
            Outcome::CompleteBounded
        } else {
            Outcome::Partial { reasons }
        };
        (result, outcome)
    }
}
