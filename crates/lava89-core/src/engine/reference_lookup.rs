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
            .map(Evidence::state)
            .or_else(|| {
                self.reference_results
                    .get(id)
                    .filter(|(at, _)| self.now.saturating_sub(*at) <= TTL)
                    .map(|(_, state)| *state)
            })
            .unwrap_or(State::Loading)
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
            let state = evidence.state();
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
