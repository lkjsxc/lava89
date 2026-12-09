//! Durable answered-page evidence: which relay answered which public page, over
//! which seconds, with which verified IDs. Restored pages are evidence only; they
//! never send, own a socket, or count as a live answer. See docs/answered-pages.md.
use super::*;
use std::ops::Range;

const MAX_RECORDS: usize = 96;
const MAX_AGE_MS: u64 = 7 * 86_400_000;
const MAX_BLOB: usize = 4 * 1024 * 1024;

pub(super) struct Record {
    family: String,
    shard: Option<String>,
    pub(super) range: Range<u64>,
    at: u64,
    present: bool,
    // Synthetic answered request carrying relay, page filter, shard and frontier.
    pub(super) page: Request,
}

#[derive(Default)]
pub struct Ledger {
    records: Vec<Record>,
    captured: BTreeSet<(String, u64)>,
    pub revision: u64,
}

fn family(filter: &NostrFilter) -> String {
    let mut family = filter.clone();
    family.until = None;
    family.limit = None;
    // A count stream's later answers carry a watermark `since`; they continue
    // the same source and merge with its earlier answers.
    if counts::stream(filter) {
        family.since = None;
    }
    want_key::key(&family)
}

fn shard_key(shard: Option<&author_shards::Shard>) -> Option<String> {
    shard.map(|s| format!("{}:{}", s.fallback, s.authors.join(",")))
}

fn eligible(r: &Request) -> bool {
    r.owns_time(None)
        && stats_relay::public_filter(&r.page_filter)
        && r.page_filter.ids.is_none()
        && r.page_filter.search.is_none()
        && !r.members.is_empty()
        && r.members.iter().all(|m| !m.starts_with("~dm"))
}

/// A finite count read whose EOSE would become held proof of its total.
pub(super) fn provable_count(r: &Request) -> bool {
    eligible(r) && counts::stream(&r.page_filter)
}

fn page(
    relay: String,
    filter: NostrFilter,
    shard: Option<author_shards::Shard>,
    received: &[(String, u64)],
    at: u64,
) -> Request {
    let mut frontier = PageFrontier::default();
    for (id, time) in received {
        frontier.record(id, *time, usize::MAX);
        frontier.confirm(id, *time);
    }
    Request {
        relay: relay.clone(),
        wire_id: String::new(),
        time_pages: None,
        priority: 0,
        purpose: "restored",
        weight: 0,
        filter: filter.clone(),
        page_filter: filter,
        shard,
        cached_until: None,
        members: BTreeSet::new(),
        role: "restored",
        read_slot: false,
        verification_retry: false,
        sent: false,
        eose: true,
        page_eose: true,
        page_answered_at: Some(at),
        deadline: u64::MAX,
        initial_deadline: u64::MAX,
        last_event: None,
        sent_at: at,
        first_attempt: false,
        fair_until: 0,
        created_at: at,
        first_event_at: None,
        last_rx: at,
        complete: true,
        live: false,
        union_safe: false,
        list_watch: false,
        asked: true,
        ready_at: at,
        received: frontier,
        page_limit: received.len().max(1),
        oldest: received.iter().map(|(_, t)| *t).min(),
        retry_delay: 1000,
        rotate_at: 0,
    }
}

impl Ledger {
    fn insert(&mut self, mut record: Record) -> bool {
        if self.records.iter().any(|r| {
            r.page.relay == record.page.relay
                && r.family == record.family
                && r.shard == record.shard
                && r.range.start <= record.range.start
                && record.range.end <= r.range.end
        }) {
            return false;
        }
        if counts::stream(&record.page.page_filter) {
            self.merge_stream(&mut record);
        }
        // A wider answer for the same source replaces the narrower ones it contains.
        self.records.retain(|r| {
            !(r.page.relay == record.page.relay
                && r.family == record.family
                && r.shard == record.shard
                && record.range.start <= r.range.start
                && r.range.end <= record.range.end)
        });
        self.records.push(record);
        // Count watermarks are a separate class so they never push out view pages.
        for (class, cap) in [(false, MAX_RECORDS), (true, counts::MAX_COUNTS)] {
            if self
                .records
                .iter()
                .filter(|r| counts::stream(&r.page.page_filter) == class)
                .count()
                > cap
            {
                self.records.sort_by_key(|r| std::cmp::Reverse(r.at));
                let mut kept = 0;
                self.records.retain(|r| {
                    counts::stream(&r.page.page_filter) != class || {
                        kept += 1;
                        kept <= cap
                    }
                });
            }
        }
        true
    }

    /// Restored pages whose every received ID is held locally.
    pub(super) fn pages(&self) -> impl Iterator<Item = &Record> {
        self.records
            .iter()
            .filter(|r| r.present && !counts::stream(&r.page.page_filter))
    }

    /// Highest end of a held restored answer for this exact relay source.
    pub(super) fn covered_end(
        &self,
        relay: &str,
        filter: &NostrFilter,
        shard: Option<&author_shards::Shard>,
        boundary: u64,
    ) -> Option<u64> {
        let family = family(filter);
        let shard = shard_key(shard);
        self.pages()
            .filter(|r| r.page.relay == relay && r.family == family && r.shard == shard)
            .filter(|r| r.range.start <= boundary)
            .map(|r| r.range.end)
            .max()
    }
}

impl Network {
    /// Copy settled public page answers into the durable ledger.
    pub(super) fn capture_answered(&mut self, now: u64) {
        let mut fresh = Vec::new();
        for (id, r) in &self.requests {
            // Before the verify queue drains, the EOSE receipt stands in.
            let answered = r.page_answered_at.unwrap_or(r.last_rx);
            if !eligible(r) || self.answered.captured.contains(&(id.clone(), answered)) {
                continue;
            }
            let Some(range) = counts::answered_range(r) else {
                continue;
            };
            let received: Vec<_> = r
                .received
                .iter()
                .filter_map(|id| Some((id.clone(), r.received.timestamp(id)?)))
                .collect();
            let filter = r.page_filter.clone();
            fresh.push((
                (id.clone(), answered),
                Record {
                    family: family(&r.page_filter),
                    shard: shard_key(r.shard.as_ref()),
                    range,
                    at: now,
                    // Evidence once `validate_answered` finds every received row held.
                    present: false,
                    page: page(r.relay.clone(), filter, r.shard.clone(), &received, now),
                },
            ));
        }
        for (key, record) in fresh {
            self.answered.captured.insert(key);
            if self.answered.insert(record) {
                self.answered.revision = self.answered.revision.wrapping_add(1);
            }
        }
        if self.answered.captured.len() > 4 * MAX_RECORDS {
            self.answered.captured.clear();
        }
    }

    /// A restored answer stays evidence only while its rows are still held.
    pub(super) fn validate_answered(&mut self, store: &crate::store::Store) {
        for record in &mut self.answered.records {
            record.present = record
                .page
                .received
                .iter()
                .all(|id| store.get(id).is_some());
        }
    }

    pub fn answered_revision(&self) -> u64 {
        self.answered.revision
    }
}

#[path = "network_answered_counts.rs"]
mod counts;
#[path = "network_answered_json.rs"]
mod json;
#[path = "network_answered_tail.rs"]
mod tail;

#[cfg(test)]
#[path = "network_answered_test.rs"]
mod tests;
