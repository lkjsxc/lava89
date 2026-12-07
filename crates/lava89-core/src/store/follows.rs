//! Parsed public follow keys by verified event ID. Every stored key has 64 ASCII bytes.
//! Up to 50,000 keys plus their String headers and 4,096 lists, including empty lists.
use super::{Id, Store, compact::encode_id};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    sync::Arc,
};

const MAX_KEYS: usize = 50_000;
const MAX_LISTS: usize = 4096;

#[derive(Default)]
pub(super) struct Cache {
    lists: HashMap<Id, Arc<[String]>>,
    oldest: VecDeque<Id>,
    keys: usize,
    #[cfg(test)]
    hits: std::cell::Cell<usize>,
    #[cfg(test)]
    misses: usize,
    #[cfg(test)]
    evictions: usize,
}

impl Cache {
    fn insert(&mut self, id: Id, keys: &Arc<[String]>) {
        if keys.len() > MAX_KEYS {
            return;
        }
        while self.keys + keys.len() > MAX_KEYS || self.lists.len() >= MAX_LISTS {
            let Some(oldest) = self.oldest.pop_front() else {
                unreachable!("follow cache entries have an insertion order")
            };
            let Some(keys) = self.lists.remove(&oldest) else {
                unreachable!("follow insertion order contains only cached entries")
            };
            self.keys -= keys.len();
            #[cfg(test)]
            {
                self.evictions += 1;
            }
        }
        self.keys += keys.len();
        self.oldest.push_back(id);
        self.lists.insert(id, Arc::clone(keys));
    }

    pub(super) fn remove(&mut self, id: &Id) {
        if let Some(keys) = self.lists.remove(id) {
            self.keys -= keys.len();
            self.oldest.retain(|old| old != id);
        }
    }
}

impl Store {
    /// Share the ordered public keys without holding a cache borrow over nested lookups.
    pub(crate) fn follow_keys(&self, pubkey: &str) -> Option<Arc<[String]>> {
        let lease = self.replaceable_lease(pubkey, 3)?;
        let mut cache = self.follows_cache.borrow_mut();
        if let Some(keys) = cache.lists.get(lease.id()) {
            #[cfg(test)]
            cache.hits.set(cache.hits.get() + 1);
            return Some(Arc::clone(keys));
        }
        #[cfg(test)]
        {
            cache.misses += 1;
        }
        // Packed p-tag IDs contain exactly the 64 lowercase hex keys accepted by the protocol.
        let mut seen = HashSet::new();
        let keys: Arc<[String]> = lease
            .tag_ids("p")
            .filter(|id| seen.insert(*id))
            .map(encode_id)
            .collect();
        cache.insert(*lease.id(), &keys);
        Some(keys)
    }

    /// Owned keys for consumers that edit, sort or send the full list.
    pub fn follows(&self, pubkey: &str) -> Option<Vec<String>> {
        self.follow_keys(pubkey).map(|keys| keys.to_vec())
    }
}

#[cfg(test)]
#[path = "follows_test.rs"]
mod tests;
