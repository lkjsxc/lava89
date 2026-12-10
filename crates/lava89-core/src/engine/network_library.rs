//! Direct library requests use the same bounded socket scheduler, without app routing.
use super::*;
use crate::store::Store;
use lava89_protocol::{EventVerifier, VerificationResult, matches_filter, parse_filter_value};

const MAX_SUBS: usize = 32;
const MAX_FILTERS: usize = 8;
const MAX_SEEN: usize = 4096;
const MAX_POSTS: usize = 32;
const CACHE_ROWS: usize = 512;
const IDLE_LEASE_MS: u64 = 1000;
const CACHE_BYTES: usize = 4 * 1024 * 1024;

struct Subscription {
    filters: Vec<NostrFilter>,
    seen: BTreeSet<String>,
    eose: bool,
}
struct Post {
    req: String,
    deadline: u64,
    answers: BTreeMap<String, Option<(bool, String)>>,
}
pub struct LibraryNetwork {
    net: Network,
    store: Store,
    verifier: EventVerifier,
    subs: BTreeMap<String, Subscription>,
    posts: BTreeMap<String, Post>,
    output: Vec<Value>,
}
impl Default for LibraryNetwork {
    fn default() -> Self {
        Self {
            net: Network::default(),
            store: Store::new(2048),
            verifier: EventVerifier::default(),
            subs: BTreeMap::new(),
            posts: BTreeMap::new(),
            output: vec![],
        }
    }
}
impl LibraryNetwork {
    pub fn configure(&mut self, urls: Vec<String>, now: u64) -> Result<(), &'static str> {
        if urls.len() > 24 || urls.iter().any(|u| normalize_relay_url(u).is_none()) {
            return Err("invalid-relays");
        }
        // Close owned envelopes before removing transports.
        let subs: Vec<_> = self.subs.keys().cloned().collect();
        for sub in &subs {
            self.remove_requests(sub);
        }
        self.net.configure(urls, now);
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
        if self.subs.len() >= MAX_SUBS
            || self.subs.contains_key(&sub)
            || sub.len() > 64
            || !(1..=MAX_FILTERS).contains(&filters.len())
            || filters.iter().map(|f| f.to_string().len()).sum::<usize>() > 32768
        {
            return Err("subscription-limit");
        }
        let filters: Vec<_> = filters
            .iter()
            .map(parse_filter_value)
            .collect::<Option<_>>()
            .ok_or("invalid-filter")?;
        let mut seen = BTreeSet::new();
        // Search is relay-defined; do not fabricate a cached search answer.
        let rows = self.store.newest(CACHE_ROWS);
        for f in &filters {
            if f.search.is_some() {
                continue;
            }
            for e in rows
                .iter()
                .filter(|e| matches_filter(e, f))
                .take(f.limit.unwrap_or(200).min(200) as usize)
            {
                if seen.insert(e.id.clone()) {
                    self.output.push(json!({"t":"event","sub":sub,"event":**e}));
                }
            }
        }
        self.subs.insert(
            sub.clone(),
            Subscription {
                filters,
                seen,
                eose: false,
            },
        );
        self.add_requests(&sub, now);
        self.tick(now);
        Ok(())
    }
    fn add_requests(&mut self, sub: &str, now: u64) {
        let filters = self.subs[sub].filters.clone();
        for relay in self.net.relay_order.clone() {
            for filter in &filters {
                self.net.next += 1;
                let id = format!("l{}", self.net.next);
                self.net.requests.insert(
                    id.clone(),
                    Request {
                        relay: relay.clone(),
                        wire_id: id,
                        purpose: "library",
                        priority: 1,
                        weight: 1,
                        filter: filter.clone(),
                        page_filter: filter.clone(),
                        shard: None,
                        cached_until: None,
                        members: BTreeSet::from([sub.to_owned()]),
                        role: "primary",
                        read_slot: false,
                        verification_retry: false,
                        sent: false,
                        eose: false,
                        page_eose: false,
                        page_answered_at: None,
                        deadline: u64::MAX,
                        initial_deadline: u64::MAX,
                        last_event: None,
                        sent_at: 0,
                        first_attempt: false,
                        fair_until: 0,
                        created_at: now,
                        first_event_at: None,
                        last_rx: now,
                        complete: false,
                        live: true,
                        union_safe: false,
                        list_watch: false,
                        asked: false,
                        ready_at: now,
                        received: PageFrontier::default(),
                        page_limit: 200,
                        time_pages: None,
                        oldest: None,
                        retry_delay: 1000,
                        rotate_at: 0,
                        live_answered_at: None,
                        wire_rows: false,
                    },
                );
            }
        }
    }
    fn remove_requests(&mut self, sub: &str) {
        let wires: BTreeSet<_> = self
            .net
            .requests
            .values()
            .filter(|r| r.members.contains(sub) && r.sent)
            .map(|r| (r.relay.clone(), r.wire_id.clone()))
            .collect();
        self.net.requests.retain(|_, r| !r.members.contains(sub));
        self.net.reported.remove(sub);
        for (relay, wire) in wires {
            self.net.close_group(&relay, &wire);
        }
    }
    pub fn unsubscribe(&mut self, sub: &str, now: u64) {
        if self.subs.remove(sub).is_some() {
            self.net.library_idle_until = now.saturating_add(IDLE_LEASE_MS);
        }
        self.remove_requests(sub);
        self.tick(now);
    }
    pub fn restore(&mut self, raw: &str) {
        if raw.len() > CACHE_BYTES {
            return;
        }
        if let Ok(events) = serde_json::from_str::<Vec<NostrEvent>>(raw) {
            for e in events.into_iter().take(CACHE_ROWS) {
                if matches!(self.verifier.verify(&e), VerificationResult::Ok(_)) {
                    self.store.insert(e, None);
                }
            }
        }
    }
    pub fn snapshot(&self) -> String {
        let mut rows = Vec::new();
        let mut bytes = 2;
        for e in self.store.newest(CACHE_ROWS) {
            if let Ok(raw) = serde_json::to_string(&*e) {
                bytes += raw.len() + 1;
                if bytes > CACHE_BYTES {
                    break;
                }
                rows.push(raw);
            }
        }
        format!("[{}]", rows.join(","))
    }
    pub fn revision(&self) -> u64 {
        self.store.revision()
    }
}
#[path = "network_library_io.rs"]
mod io;
#[cfg(test)]
#[path = "network_library_test.rs"]
mod tests;
