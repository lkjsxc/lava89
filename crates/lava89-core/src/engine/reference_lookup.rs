//! Finite ID lookup evidence, shared by the bounded visible reference collector.
//! Retain at most 4096 results for five minutes; no event bodies or extra reads.
use super::network::Network;
use std::collections::BTreeMap;

const TTL: u64 = 300_000;
const CAP: usize = 4096;
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum State {
    Loading,
    Missing,
    Error,
}
#[derive(Clone, Copy)]
struct Evidence {
    pending: bool,
    absent: bool,
}
impl Evidence {
    fn state(self) -> State {
        if self.pending {
            State::Loading
        } else if self.absent {
            State::Missing
        } else {
            State::Error
        }
    }
}
impl Network {
    pub(super) fn reference_lookup(&self, id: &str) -> State {
        if self.verifying {
            return State::Loading;
        }
        if let Some(address) = super::thread::address(id) {
            return self.address_lookup(super::thread::address_filter(address));
        }
        let mut result = None;
        for r in self.requests.values().filter(|r| {
            r.filter
                .ids
                .as_ref()
                .is_some_and(|ids| ids.iter().any(|key| key == id))
        }) {
            let evidence = result.get_or_insert(Evidence {
                pending: false,
                absent: true,
            });
            evidence.pending |= !(r.complete || r.eose);
            evidence.absent &=
                r.asked && r.eose && r.received.len() < r.page_limit && !r.received.contains(id);
        }
        result
            .map(|evidence| self.settled(id, evidence))
            .or_else(|| {
                self.reference_results
                    .get(id)
                    .filter(|(at, _)| self.now.saturating_sub(*at) <= TTL)
                    .map(|(_, state)| *state)
            })
            .unwrap_or(State::Loading)
    }

    /// A post is not missing while a relay its quote names has still to be asked.
    fn settled(&self, id: &str, evidence: Evidence) -> State {
        match evidence.state() {
            State::Missing | State::Error if self.hint_left(id) => State::Loading,
            state => state,
        }
    }

    /// An address is looked for only while a row showing it is near, so its own requests are the evidence.
    fn address_lookup(&self, filter: lava89_protocol::NostrFilter) -> State {
        let asked: Vec<_> = self
            .requests
            .values()
            .filter(|r| r.filter == filter)
            .collect();
        if asked.is_empty() || asked.iter().any(|r| !(r.complete || r.eose)) {
            return State::Loading;
        }
        if asked.iter().all(|r| r.asked && r.eose) {
            State::Missing
        } else {
            State::Error
        }
    }

    pub(super) fn remember_reference_results(&mut self, store: &crate::store::Store, now: u64) {
        self.reference_results
            .retain(|_, (at, _)| now.saturating_sub(*at) <= TTL);
        if self.verifying {
            return;
        }
        // Aggregate once, rather than scanning the entire request set for every ID.
        let mut results = BTreeMap::<String, Evidence>::new();
        for r in self.requests.values() {
            if let Some(ids) = &r.filter.ids {
                for id in ids {
                    let evidence = results.entry(id.clone()).or_insert(Evidence {
                        pending: false,
                        absent: true,
                    });
                    evidence.pending |= !(r.complete || r.eose);
                    evidence.absent &= r.asked
                        && r.eose
                        && r.received.len() < r.page_limit
                        && !r.received.contains(id);
                }
            }
        }
        for (id, evidence) in results {
            if store.lease(&id).is_some()
                || store.verified_deleted(&id)
                || store.verified_expired(&id)
            {
                self.reference_results.remove(&id);
                continue;
            }
            let state = self.settled(&id, evidence);
            if state != State::Loading {
                self.reference_results.insert(id, (now, state));
            } else {
                self.reference_results.remove(&id);
            }
        }
        let extra = self.reference_results.len().saturating_sub(CAP);
        if extra != 0 {
            let mut by_age: Vec<_> = self
                .reference_results
                .iter()
                .map(|(id, (at, _))| (*at, id.clone()))
                .collect();
            by_age.sort_unstable();
            for (_, id) in by_age.into_iter().take(extra) {
                self.reference_results.remove(&id);
            }
        }
    }
}
