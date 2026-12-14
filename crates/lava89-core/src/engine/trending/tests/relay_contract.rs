//! Executable model for the deferred diagnostic lane. No production plan,
//! socket, cache write or fallback if a caller requests the unsupported mode.
use super::*;
use crate::engine::wire::Input;
use std::collections::BTreeSet;

#[derive(Debug, PartialEq)]
struct Filter {
    relay: &'static str,
    kind: u64,
    since: u64,
    until: u64,
    limit: usize,
    authors: Vec<u64>,
}
fn plan(free: usize, online: &[&'static str], cohort: &[u64]) -> (Vec<Filter>, bool) {
    let mut authors = cohort.to_vec();
    authors.sort_unstable();
    authors.truncate(64);
    let mut filters = vec![];
    for &relay in online.iter().take(free.min(2)) {
        for kind in [1, 7, 6] {
            filters.push(Filter {
                relay,
                kind,
                since: NOW - 3600,
                until: NOW,
                limit: 64,
                authors: authors.clone(),
            });
        }
    }
    let partial = filters.len() < 3 * online.len() || authors.len() < cohort.len();
    (filters, partial)
}
#[derive(Default)]
struct Attempt {
    wire: u64,
    raw: BTreeSet<u64>,
    positive: BTreeSet<u64>,
    pending: BTreeSet<u64>,
    eose: bool,
    lost: bool,
    cancelled: bool,
}
impl Attempt {
    fn frame(&mut self, id: u64, known: bool) {
        self.raw.insert(id);
        if self.raw.len() >= 64 {
            self.lost = true;
        }
        if self.raw.len() > 64 || self.cancelled || self.eose {
            return;
        }
        if known {
            self.positive.insert(id);
        } else if self.pending.len() < 16 {
            self.pending.insert(id);
        } else {
            self.lost = true;
        }
    }
    fn verified(&mut self, wire: u64, id: u64, valid: bool) {
        if !self.cancelled && wire == self.wire && self.pending.remove(&id) {
            if valid {
                self.positive.insert(id);
            } else {
                self.lost = true;
            }
        }
    }
    fn complete(&self) -> bool {
        self.eose && self.pending.is_empty() && !self.lost && !self.cancelled
    }
    fn cancel(&mut self, cache: &mut Service, engine: &Engine) -> service::Replies {
        self.pending.clear();
        self.cancelled = true;
        cache.validate(engine, Some(&id(1)), MS)
    }
}

#[test]
fn relay_mock_only_spare_slots_one_attempt_verified_union_and_loss() {
    let mut e = engine();
    let input = serde_json::from_value(json!({"t":"trending.start","req":"r","query":{
        "cohort":"all","window":"h6","mode":"sampleRelays"}}))
    .expect("rpc");
    let Input::TrendingStart(start) = input else {
        unreachable!()
    };
    let out = Service::default().start(&e, Some(&id(1)), 1, start, MS);
    assert_eq!(wire(&out[0])["update"]["outcome"]["code"], "unsupported");
    let revision = e.store.revision();
    let relays = [A, B, "wss://third.test/"];
    let follows = (1..=65).rev().collect::<Vec<_>>();
    assert_eq!(plan(0, &relays, &follows), (vec![], true));
    let (filters, partial) = plan(1, &relays, &follows);
    assert!(partial);
    assert_eq!(filters.len(), 3);
    assert_eq!(
        filters[0],
        Filter {
            relay: A,
            kind: 1,
            since: NOW - 3600,
            until: NOW,
            limit: 64,
            authors: (1..=64).collect()
        }
    );
    assert_eq!(plan(4, &relays, &[]).0.len(), 6);
    assert!(!plan(2, &[A, B], &[]).1);
    let mut sample = Attempt {
        wire: 8,
        ..Default::default()
    };
    sample.frame(1, true);
    sample.frame(2, false);
    sample.eose = true;
    sample.verified(7, 2, true);
    assert!(!sample.complete());
    sample.verified(8, 2, true);
    assert!(sample.complete());
    let cache = BTreeSet::from([1, 3]);
    assert_eq!(cache.union(&sample.positive).count(), 3);
    let mut invalid = Attempt::default();
    invalid.frame(1, false);
    invalid.verified(0, 1, false);
    invalid.eose = true;
    assert!(!invalid.complete());
    let mut over = Attempt::default();
    for i in 1..=65 {
        over.frame(i, true);
    }
    over.eose = true;
    assert!(!over.complete());
    assert_eq!(over.positive.len(), 64);
    let mut dropped = Attempt::default();
    for i in 1..=17 {
        dropped.frame(i, false);
    }
    assert!(dropped.lost);
    let mut timeout = Attempt::default();
    timeout.frame(5, false);
    assert!(!timeout.complete());
    let mut held = Service::default();
    launch(&mut held, &e, &id(1), Cohort::All);
    finish(&mut held, &e, &id(1));
    assert!(timeout.cancel(&mut held, &e).is_empty());
    assert!(held.active());
    timeout.verified(0, 5, true);
    assert!(timeout.positive.is_empty());
    e.network.configured_reads.remove(A);
    let revoked = dropped.cancel(&mut held, &e);
    assert_eq!(wire(&revoked[0])["t"], "trending.invalidated");
    assert!(!held.active());
    assert!(e.network.drain_effects().is_empty());
    assert_eq!(revision, e.store.revision());
}
