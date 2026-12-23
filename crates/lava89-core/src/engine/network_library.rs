//! Shared filter admission, verification, replay and persistence for both library transports.
use super::*;
use crate::store::Store;
use lava89_protocol::{EventVerifier, matches_filter, parse_filter_value};

#[path = "network_library_budget.rs"]
mod budget;
pub use budget::LibraryBudgets;
use budget::{FILTER_BYTES, Seen};
const IDLE_LEASE_MS: u64 = 1000;

struct Subscription {
    filters: Vec<NostrFilter>,
    filter_bytes: usize,
    seen: Seen,
    eose: bool,
    detailed: bool,
}
struct Post {
    charge: usize,
    req: String,
    deadline: u64,
    answers: BTreeMap<String, Option<(bool, String)>>,
}
impl Post {
    /// Record a relay's first answer and return its progress message.
    fn answer(&mut self, relay: &str, ok: bool, message: String) -> Option<Value> {
        let slot = self.answers.get_mut(relay).filter(|a| a.is_none())?;
        let result = json!({"url":relay,"ok":ok,"message":message});
        *slot = Some((ok, message));
        Some(json!({"t":"publish-relay","req":self.req,"result":result}))
    }
}
#[path = "network_library_reader.rs"]
mod reader;
pub use reader::LibraryReader;
pub type LibraryNetwork = Library<Network>;

pub struct Library<T> {
    budgets: LibraryBudgets,
    net: T,
    auth_key: Option<String>,
    // One physical signEvent call, even if its socket or demand disappears.
    signing: Option<signing::Flight>,
    // Client-only, reserve a fixed-size URL digest for each refusal.
    declined: BTreeSet<[u8; 32]>,
    // Only active detailed subscriptions and their budgeted original routes.
    waiting: BTreeSet<(String, String)>,
    store: Store,
    verifier: EventVerifier,
    subs: BTreeMap<String, Subscription>,
    posts: BTreeMap<String, Post>,
    output: Vec<Value>,
}
impl Default for LibraryNetwork {
    fn default() -> Self {
        Self::new(LibraryBudgets::default())
    }
}
impl<T: Default> Library<T> {
    fn new(budgets: LibraryBudgets) -> Self {
        Self {
            budgets,
            net: T::default(),
            auth_key: None,
            signing: None,
            declined: BTreeSet::new(),
            waiting: BTreeSet::new(),
            store: Store::new(
                budgets.cache_bytes / size_of::<crate::store::compact::CompactEvent>(),
            )
            .with_byte_cap(budgets.cache_bytes),
            verifier: EventVerifier::with_byte_budget(budgets.verification_bytes),
            subs: BTreeMap::new(),
            posts: BTreeMap::new(),
            output: vec![],
        }
    }
    fn admit(&mut self, sub: &str, filters: Vec<Value>, routes: usize) -> Result<(), &'static str> {
        let filter_bytes = filters
            .iter()
            .try_fold(0usize, |used, f| {
                used.checked_add(f.to_string().len())
                    .filter(|n| *n <= FILTER_BYTES)
            })
            .ok_or("subscription-limit")?;
        if self.subs.contains_key(sub)
            || sub.len() > 64
            || filters.is_empty()
            || !self.fits(routes, Some((filters.len(), filter_bytes)))
        {
            return Err("subscription-limit");
        }
        let filters: Vec<_> = filters
            .iter()
            .map(parse_filter_value)
            .collect::<Option<_>>()
            .ok_or("invalid-filter")?;
        let mut seen = Seen::default();
        // Search is relay-defined; do not fabricate a cached search answer.
        // Positions are stable across filters. A duplicate still consumes a limit slot.
        let mut emitted = vec![false; self.store.len()];
        for f in &filters {
            if f.search.is_some() || f.limit == Some(0) {
                continue;
            }
            for (index, row) in self
                .store
                .newest_matching(emitted.len(), f)
                .take(f.limit.unwrap_or(200).min(200) as usize)
            {
                if !emitted[index] {
                    emitted[index] = true;
                    let event = row.to_nostr();
                    seen.insert(*row.id(), self.budgets.dedup_bytes);
                    self.output
                        .push(json!({"t":"event","sub":sub,"event":event}));
                }
            }
        }
        self.subs.insert(
            sub.to_owned(),
            Subscription {
                filters,
                filter_bytes,
                seen,
                eose: false,
                detailed: false,
            },
        );
        Ok(())
    }
    pub fn output(&mut self) -> Vec<Value> {
        std::mem::take(&mut self.output)
    }
    pub fn restore(&mut self, raw: &str) {
        if raw.len() > self.budgets.snapshot_bytes {
            return;
        }
        if let Ok(events) = serde_json::from_str::<Vec<NostrEvent>>(raw) {
            for e in events.into_iter().take(self.budgets.max_restore_events) {
                if self.verifier.verify_ref(&e).is_ok() {
                    self.store.insert(e, None);
                }
            }
        }
    }
    pub fn snapshot(&self) -> String {
        let mut bytes = vec![b'['];
        for row in self.store.newest_compact(self.budgets.max_restore_events) {
            let start = bytes.len();
            // Reserve the closing bracket and the first separator charged by the cache.
            // Payload bytes are a lower bound before JSON escaping and field names.
            if start + row.wire_bytes + 2 > self.budgets.snapshot_bytes {
                break;
            }
            if start > 1 {
                bytes.push(b',');
            }
            if serde_json::to_writer(&mut bytes, &row.to_nostr()).is_err() {
                bytes.truncate(start);
                continue;
            }
            if bytes.len() + 2 > self.budgets.snapshot_bytes {
                bytes.truncate(start);
                break;
            }
        }
        bytes.push(b']');
        String::from_utf8(bytes).unwrap_or_else(|_| unreachable!("serde_json writes UTF-8"))
    }
    pub fn revision(&self) -> u64 {
        self.store.revision()
    }
}
impl LibraryNetwork {
    pub fn with_budgets(budgets: LibraryBudgets) -> Result<Self, &'static str> {
        budgets.validate(false)?;
        Ok(Self::new(budgets))
    }
    pub fn configure(&mut self, urls: Vec<String>, now: u64) -> Result<(), &'static str> {
        let mut seen = BTreeSet::new();
        let mut routes = Vec::new();
        for raw in urls {
            let url = normalize_relay_url(&raw)
                .filter(|u| u.len() <= 4096)
                .ok_or("invalid-relays")?;
            if seen.insert(url.clone()) {
                if routes.len() >= self.budgets.max_relays {
                    return Err("invalid-relays");
                }
                routes.push(url);
            }
        }
        // Check the replacement before ending any queries or closing live wires.
        if !self.fits(routes.len(), None) {
            return Err("subscription-limit");
        }
        self.end_queries();
        // Close owned envelopes before removing transports.
        let subs: Vec<_> = self.subs.keys().cloned().collect();
        for sub in &subs {
            self.remove_requests(sub, None);
        }
        self.net.configure_library(routes, now);
        self.net.library_idle_until = now.saturating_add(IDLE_LEASE_MS);
        for relay in self.net.relays.values_mut() {
            if relay.max_filters == 0 {
                relay.max_filters = 8;
            }
        }
        for sub in subs {
            self.add_requests(&sub, now);
        }
        self.tick(now);
        Ok(())
    }
    pub fn subscribe(
        &mut self,
        sub: String,
        filters: Vec<Value>,
        now: u64,
    ) -> Result<(), &'static str> {
        self.admit(&sub, filters, self.net.relay_order.len())?;
        self.add_requests(&sub, now);
        self.tick(now);
        Ok(())
    }
    pub fn unsubscribe(&mut self, sub: &str, now: u64) {
        if self.subs.remove(sub).is_some() {
            self.net.library_idle_until = now.saturating_add(IDLE_LEASE_MS);
        }
        self.remove_requests(sub, None);
        self.tick(now);
    }
}
#[cfg(test)]
#[path = "network_library_cache_test.rs"]
mod cache_tests;
#[path = "network_library_io.rs"]
mod io;
#[path = "network_library_query.rs"]
mod query;
#[path = "network_library_requests.rs"]
mod requests;
#[path = "network_library_auth.rs"]
mod signing;
#[cfg(test)]
#[path = "network_library_test.rs"]
mod tests;
