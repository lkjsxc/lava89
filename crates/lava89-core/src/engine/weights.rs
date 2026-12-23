//! One account-scoped policy for bounded choices. Never changes feed chronology.
use super::settings::{PrivateLists, list_tags};
use crate::store::{Query, Store};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

// Only the latest nonempty public graph (at most 12000 keys) survives plans.
#[derive(Default)]
pub(crate) struct FollowGraph(std::cell::RefCell<Option<Arc<Graph>>>);

struct Graph {
    owner: String,
    scores: BTreeMap<String, u64>,
}

impl FollowGraph {
    pub(crate) fn invalidate(&mut self, author: &str) {
        let cached = self.0.get_mut();
        // Direct follows are dependencies even before their first list arrives.
        if cached
            .as_ref()
            .is_some_and(|g| g.owner == author || g.scores.get(author) == Some(&32))
        {
            *cached = None;
        }
    }

    fn get(&self, store: &Store, account: &str) -> Option<Arc<Graph>> {
        if let Some(graph) = self.0.borrow().as_ref().filter(|g| g.owner == account) {
            return Some(Arc::clone(graph));
        }
        let follows = store.follow_keys(account)?;
        if follows.is_empty() {
            return None;
        }
        let mut scores = BTreeMap::new();
        for person in follows.iter().take(6000) {
            scores.insert(person.clone(), 32);
        }
        for person in follows.iter().take(6000) {
            if scores.len() >= 12000 {
                break;
            }
            if let Some(list) = store.follow_keys(person) {
                for p in list.iter().take(6000) {
                    if scores.len() >= 12000 {
                        break;
                    }
                    if !scores.contains_key(p) {
                        scores.insert(p.clone(), 8);
                    }
                }
            }
        }

        let graph = Arc::new(Graph {
            owner: account.to_owned(),
            scores,
        });
        self.0.replace(Some(Arc::clone(&graph)));
        Some(graph)
    }
}

pub struct Weights<'a> {
    store: &'a Store,
    private: &'a PrivateLists,
    account: Option<String>,
    graph: Option<Arc<Graph>>,
    // At most 2000 interaction targets and the account.
    scores: BTreeMap<String, u64>,
    // The account's mute list, read once: route selection asks per author and candidate.
    muted: BTreeSet<String>,
}
impl<'a> Weights<'a> {
    pub fn new(store: &'a Store, private: &'a PrivateLists, account: Option<&str>) -> Self {
        let mut scores = BTreeMap::<String, u64>::new();
        if let Some(account) = account {
            #[cfg(test)]
            store
                .signed_weight_builds
                .set(store.signed_weight_builds.get() + 1);
            for event in store.feed(&Query {
                authors: Some([account.to_owned()].into()),
                kinds: vec![1, 42, 7],
                limit: 2000,
                ..Default::default()
            }) {
                let target = if event.kind == 7 {
                    lava89_protocol::tags::tag_values(&event, "e")
                        .last()
                        .cloned()
                } else {
                    lava89_protocol::reply_parent(&event)
                };
                // Trust a retained verified target, never an unvalidated p-tag claim.
                if let Some(target) = target.and_then(|id| store.get(&id)) {
                    let score = scores.entry(target.pubkey.clone()).or_default();
                    *score = (*score).max(16);
                }
            }
            scores.insert(account.to_owned(), 64);
        }
        let muted = account
            .and_then(|account| store.replaceable(account, 10000))
            .map(|list| {
                list_tags(&list, private)
                    .into_iter()
                    .filter(|tag| tag.first().is_some_and(|name| name == "p"))
                    .filter_map(|tag| tag.into_iter().nth(1))
                    .collect()
            })
            .unwrap_or_default();
        Self {
            store,
            private,
            account: account.map(str::to_owned),
            graph: account.and_then(|key| store.follow_graph.get(store, key)),
            scores,
            muted,
        }
    }
    pub fn person(&self, person: &str) -> u64 {
        if self.muted.contains(person) {
            0
        } else {
            let public = self.graph.as_ref().and_then(|g| g.scores.get(person));
            self.scores.get(person).max(public).copied().unwrap_or(1)
        }
    }
    pub fn event(&self, event: &lava89_protocol::NostrEvent) -> u64 {
        let query = super::protocol::Query {
            account: self.account.clone(),
            ..Default::default()
        };
        if super::query::hidden_with_lists(self.store, &query, event, self.private).is_some() {
            0
        } else {
            self.person(&event.pubkey)
        }
    }
}

/// Lazy policies shared by visible people, profile hydration and routing in one plan.
/// At most one entry per wanted account; only public follow scores can outlive a plan.
pub(crate) struct PlanWeights<'a> {
    pub(super) store: &'a Store,
    pub(super) private: &'a PrivateLists,
    policies: BTreeMap<String, Weights<'a>>,
    visitor: Option<Weights<'a>>,
}
impl<'a> PlanWeights<'a> {
    pub fn new(store: &'a Store, private: &'a PrivateLists) -> Self {
        Self {
            store,
            private,
            policies: BTreeMap::new(),
            visitor: None,
        }
    }
    pub fn get(&mut self, account: Option<&str>) -> &Weights<'a> {
        let Some(account) = account else {
            return self
                .visitor
                .get_or_insert_with(|| Weights::new(self.store, self.private, None));
        };
        if !self.policies.contains_key(account) {
            self.policies.insert(
                account.to_owned(),
                Weights::new(self.store, self.private, Some(account)),
            );
        }
        &self.policies[account]
    }
    pub fn request(&mut self, account: Option<&str>, f: &lava89_protocol::NostrFilter) -> u64 {
        let store = self.store;
        let policy = std::cell::LazyCell::new(|| self.get(account));
        let authors = f.authors.iter().flatten().map(|p| policy.person(p)).max();
        let events = f
            .ids
            .iter()
            .flatten()
            .chain(f.tags.get("e").into_iter().flatten())
            .filter_map(|id| store.get(id))
            .map(|e| policy.event(&e))
            .max();
        authors.into_iter().chain(events).max().unwrap_or(1)
    }
    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.policies.len() + usize::from(self.visitor.is_some())
    }
}
