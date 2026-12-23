//! Per-client reservations. No relay-supplied value can raise a budget.
use super::*;
use crate::store::compact::Id;
use lava89_nips::keys::VerificationCache;
use std::collections::VecDeque;

const MIB: usize = 1024 * 1024;
pub(super) const FILTER_BYTES: usize = 32 * 1024;
// Reserve a request, two filter copies, and a full 200-ID page per route.
// The page allowance includes indexing, timestamps and wire ownership.
const ROUTE_BYTES: usize = 32 * 1024;
const ID_BYTES: usize = 192; // FIFO spare capacity plus sparse ordered index.

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct LibraryBudgets {
    pub verification_bytes: usize,
    pub cache_bytes: usize,
    pub snapshot_bytes: usize,
    pub max_restore_events: usize,
    pub subscription_bytes: usize,
    pub dedup_bytes: usize,
    pub publication_bytes: usize,
    pub max_relays: usize,
    pub decline_bytes: usize,
}
impl Default for LibraryBudgets {
    fn default() -> Self {
        Self {
            verification_bytes: VerificationCache::DEFAULT_BYTES,
            cache_bytes: 64 * MIB,
            snapshot_bytes: 4 * MIB,
            // Startup signature work is synchronous, even for tiny events.
            max_restore_events: 512,
            subscription_bytes: 64 * MIB,
            dedup_bytes: MIB,
            publication_bytes: 32 * MIB,
            max_relays: 24,
            decline_bytes: 8192,
        }
    }
}

impl LibraryBudgets {
    pub(super) fn validate(&self, allow_uncached: bool) -> Result<(), &'static str> {
        if self.verification_bytes > VerificationCache::MAX_BYTES
            || !((MIB..=64 * MIB).contains(&self.cache_bytes)
                || allow_uncached && self.cache_bytes == 0)
            || !(2..=16 * MIB).contains(&self.snapshot_bytes)
            || !(1..=4096).contains(&self.max_restore_events)
            || !(1..=128 * MIB).contains(&self.subscription_bytes)
            || !(1024..=4 * MIB).contains(&self.dedup_bytes)
            || !(1..=64 * MIB).contains(&self.publication_bytes)
            || !(1..=64).contains(&self.max_relays)
            || !(32..=MIB).contains(&self.decline_bytes)
        {
            return Err("invalid-budgets");
        }
        Ok(())
    }
}

// Charge even without transports: each filter still runs a local cache scan.
// Include a conservative expansion allowance for many tiny tag values.
fn charge(count: usize, bytes: usize, routes: usize) -> usize {
    let filters = count * size_of::<NostrFilter>() + 12 * bytes;
    // The product can exceed usize on wasm32 even for a 32 KiB array of {}.
    (count * FILTER_BYTES + filters)
        .saturating_add(routes.saturating_mul(count * ROUTE_BYTES + 2 * filters))
}

impl<T> Library<T> {
    pub(super) fn fits(&self, routes: usize, additional: Option<(usize, usize)>) -> bool {
        let mut remaining = self.budgets.subscription_bytes;
        let existing = self
            .subs
            .values()
            .filter(|s| additional.is_some() || !s.detailed)
            .map(|s| (s.filters.len(), s.filter_bytes));
        for (count, bytes) in existing.chain(additional) {
            let cost = charge(count, bytes, routes).saturating_add(self.budgets.dedup_bytes);
            let Some(left) = remaining.checked_sub(cost) else {
                return false;
            };
            remaining = left;
        }
        true
    }
}

#[derive(Default)]
pub(super) struct Seen {
    pub(super) ids: BTreeSet<Id>,
    order: VecDeque<Id>,
}
impl Seen {
    pub(super) fn insert(&mut self, id: Id, budget: usize) -> bool {
        if !self.ids.insert(id) {
            return false;
        }
        if self.order.len() >= budget / ID_BYTES
            && let Some(old) = self.order.pop_front()
        {
            self.ids.remove(&old);
        }
        self.order.push_back(id);
        true
    }
}
