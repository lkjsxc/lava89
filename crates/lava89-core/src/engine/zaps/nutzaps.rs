//! Bounded public ecash receipt evidence, scoped to current note demand.
#[path = "nutzap_validate.rs"]
mod validate;
use super::{ReceiptRow, Target};
use crate::{
    engine::native_wallet as wallet,
    store::{Query, Store},
};
use std::collections::{BTreeMap, BTreeSet};
use validate::{Candidate, KeyRequest, Reason, tag};

const MAX_CANDIDATES: usize = 16_000;
const MAX_KEYS: usize = 128;
const MAX_RUNNING: usize = 4;

enum Keys {
    Queued,
    Running,
    Ready(Option<wallet::Keyset>),
}
enum Verdict {
    Waiting(Vec<KeyRequest>),
    Valid(Box<ReceiptRow>, Vec<String>),
    Invalid,
}
struct Entry {
    policy: String,
    verdict: Verdict,
}

#[derive(Default)]
pub struct Nutzaps {
    pub allow_loopback: bool,
    revision: Option<u64>,
    index: BTreeMap<String, Vec<String>>,
    entries: BTreeMap<String, Entry>,
    keys: BTreeMap<KeyRequest, Keys>,
    authors: BTreeSet<String>,
    pending: BTreeSet<Target>,
    first_missing: BTreeMap<String, (u64, bool)>,
    debug: BTreeMap<Reason, u64>,
    pub revision_count: u64,
}
impl Nutzaps {
    pub fn authors(&self) -> &BTreeSet<String> {
        &self.authors
    }
    pub fn pending(&self, target: &Target) -> bool {
        self.pending.contains(target)
    }
    pub fn debug(&self) -> &BTreeMap<Reason, u64> {
        &self.debug
    }
    fn rejected(&mut self, reason: Reason) {
        let counter = self.debug.entry(reason).or_default();
        *counter = counter.saturating_add(1);
    }
    fn changed(&mut self) {
        self.revision_count = self.revision_count.saturating_add(1);
    }
    pub fn sync(&mut self, store: &Store, demand: &[Target], now: u64) -> bool {
        if self.revision != Some(store.revision()) {
            self.revision = Some(store.revision());
            self.index.clear();
            for raw in store.feed(&Query {
                kinds: vec![9321],
                limit: MAX_CANDIDATES,
                ..Default::default()
            }) {
                if let Some(id) = tag(&raw, "e") {
                    self.index
                        .entry(id.into())
                        .or_default()
                        .push(raw.id.clone());
                }
            }
            let ids: BTreeSet<_> = self.index.values().flatten().collect();
            self.entries.retain(|id, _| ids.contains(id));
            self.first_missing
                .retain(|id, _| self.index.contains_key(id));
        }
        let mut authors = BTreeSet::new();
        let mut pending = BTreeSet::new();
        let mut needed = BTreeSet::new();
        let mut budget = 4;
        for target in demand {
            let Target::Event { id } = target else {
                continue;
            };
            let Some(note) = store.get(id) else { continue };
            authors.insert(note.pubkey.clone());
            let Some(ids) = self.index.get(id).cloned() else {
                continue;
            };
            let Some(policy) = store.replaceable(&note.pubkey, 10019) else {
                let (first, reported) =
                    self.first_missing.entry(id.clone()).or_insert((now, false));
                if now < first.saturating_add(12) {
                    pending.insert(target.clone());
                } else if !*reported {
                    *reported = true;
                    self.rejected("missing-policy");
                }
                continue;
            };
            for raw_id in ids.iter().take(200) {
                let ready = self.entries.get(raw_id).filter(|e| e.policy == policy.id);
                if let Some(entry) = ready {
                    match &entry.verdict {
                        Verdict::Waiting(keys) => {
                            if keys
                                .iter()
                                .any(|k| !matches!(self.keys.get(k), Some(Keys::Ready(_))))
                            {
                                needed.extend(keys.iter().cloned());
                                for key in keys {
                                    if !self.keys.contains_key(key) && self.keys.len() < MAX_KEYS {
                                        self.keys.insert(key.clone(), Keys::Queued);
                                    }
                                }
                                pending.insert(target.clone());
                                continue;
                            }
                        }
                        _ => continue,
                    }
                }
                if budget == 0 {
                    pending.insert(target.clone());
                    continue;
                }
                budget -= 1;
                let Some(raw) = store.get(raw_id) else {
                    continue;
                };
                let verdict =
                    match validate::validate(&raw, &note, &policy, now, self.allow_loopback) {
                        Err(reason) => {
                            self.rejected(reason);
                            Verdict::Invalid
                        }
                        Ok(candidate) => match self.verify(&candidate) {
                            Err(reason) => {
                                self.rejected(reason);
                                Verdict::Invalid
                            }
                            Ok(keys) if !keys.is_empty() => {
                                needed.extend(keys.iter().cloned());
                                pending.insert(target.clone());
                                Verdict::Waiting(keys)
                            }
                            Ok(_) => Verdict::Valid(
                                Box::new(validate::row(
                                    &raw,
                                    &note,
                                    &policy,
                                    &candidate.mint,
                                    candidate.amount,
                                    now,
                                )),
                                candidate.identities,
                            ),
                        },
                    };
                self.entries.insert(
                    raw_id.clone(),
                    Entry {
                        policy: policy.id.clone(),
                        verdict,
                    },
                );
                self.changed();
            }
        }
        // A queued read that has lost its demand never starts. In-flight reads
        // have a hard deadline and only four can exist at once.
        self.keys
            .retain(|k, v| !matches!(v, Keys::Queued) || needed.contains(k));
        self.pending = pending;
        let changed = self.authors != authors;
        self.authors = authors;
        changed
    }
    fn verify(&mut self, candidate: &Candidate) -> Result<Vec<KeyRequest>, Reason> {
        let mut waiting = BTreeSet::new();
        for proof in &candidate.proofs {
            let key = (candidate.mint.clone(), proof.id.clone());
            if !self.keys.contains_key(&key) {
                if self.keys.len() >= MAX_KEYS {
                    return Err("key-limit");
                }
                self.keys.insert(key.clone(), Keys::Queued);
            }
            match self.keys.get(&key) {
                Some(Keys::Ready(Some(set))) => {
                    let k = set.keys.get(&proof.amount).ok_or("key-amount")?;
                    proof.verify(k).ok_or("dleq")?;
                }
                Some(Keys::Ready(None)) => return Err("key-unavailable"),
                _ => {
                    waiting.insert(key);
                }
            }
        }
        Ok(waiting.into_iter().collect())
    }
    pub fn take_requests(&mut self) -> Vec<KeyRequest> {
        let slots = MAX_RUNNING.saturating_sub(
            self.keys
                .values()
                .filter(|k| matches!(k, Keys::Running))
                .count(),
        );
        let jobs: Vec<_> = self
            .keys
            .iter()
            .filter(|(_, v)| matches!(v, Keys::Queued))
            .take(slots)
            .map(|(k, _)| k.clone())
            .collect();
        for k in &jobs {
            self.keys.insert(k.clone(), Keys::Running);
        }
        jobs
    }
    pub fn seed_keys(&mut self, mint: &str, set: wallet::Keyset) {
        let key = (mint.to_owned(), set.id.clone());
        if self.keys.contains_key(&key) || self.keys.len() < MAX_KEYS {
            self.keys.insert(key, Keys::Ready(Some(set)));
        }
    }
    pub fn complete(&mut self, key: KeyRequest, material: Option<wallet::Keyset>) {
        if matches!(self.keys.get(&key), Some(Keys::Running)) {
            self.keys.insert(key, Keys::Ready(material));
        }
    }
}
#[path = "nutzap_projection.rs"]
mod projection;
