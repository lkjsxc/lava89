//! Count watermarks: a relay that answered a count stream up to a second need not
//! resend it after a reload or a revisit, while every event it sent is still held.
//! A missing row voids the watermark; nothing is evicted.
use super::*;

pub(super) const MAX_COUNTS: usize = 64;

/// The selector naming a count stream's targets; `None` for any other filter.
/// Streams: `#e` buckets with reaction, zap or ecash kinds, and a profile's
/// totals, its followers (`#p` kind 3) and its notes (one author, kind 1).
pub(super) fn target_key(filter: &NostrFilter) -> Option<&'static str> {
    let kinds = filter.kinds.as_deref()?;
    if filter.tags.contains_key("e") && kinds.iter().any(|k| matches!(k, 7 | 9321 | 9735)) {
        return Some("e");
    }
    if kinds == [3]
        && filter.authors.is_none()
        && filter.tags.len() == 1
        && filter.tags.contains_key("p")
    {
        return Some("p");
    }
    if kinds == [1]
        && filter.tags.is_empty()
        && filter.authors.as_ref().is_some_and(|a| a.len() == 1)
    {
        return Some("authors");
    }
    None
}

fn targets<'a>(filter: &'a NostrFilter, key: &str) -> Option<&'a Vec<String>> {
    if key == "authors" {
        filter.authors.as_ref()
    } else {
        filter.tags.get(key)
    }
}

pub(super) fn stream(filter: &NostrFilter) -> bool {
    target_key(filter).is_some()
}

/// A page ends at its upper bound; a count stream's answer ends at its EOSE
/// (its last receipt until the verify queue drains and stamps the answer).
pub(super) fn answered_range(r: &Request) -> Option<Range<u64>> {
    let range = r.delivered_range()?;
    if !stream(&r.page_filter) {
        return Some(range);
    }
    let end = (r.page_answered_at.unwrap_or(r.last_rx) / 1000).saturating_add(1);
    (range.start < end).then_some(range.start..end)
}

impl Ledger {
    /// Fold held answers of the same count stream that overlap or adjoin
    /// `record` into it, so a watermarked re-read extends one record instead of
    /// adding another that would push the chain's base out of the cap.
    pub(super) fn merge_stream(&mut self, record: &mut Record) {
        let joins = |r: &Record| {
            r.present
                && r.page.relay == record.page.relay
                && r.family == record.family
                && r.shard == record.shard
                && r.range.start <= record.range.end
                && record.range.start <= r.range.end
        };
        if !self.records.iter().any(joins) {
            return;
        }
        let mut range = record.range.clone();
        let mut received: BTreeMap<String, u64> = record
            .page
            .received
            .iter()
            .filter_map(|id| Some((id.clone(), record.page.received.timestamp(id)?)))
            .collect();
        let mut filter = record.page.page_filter.clone();
        self.records.retain(|r| {
            if !joins(r) {
                return true;
            }
            range = range.start.min(r.range.start)..range.end.max(r.range.end);
            for id in r.page.received.iter() {
                if let Some(at) = r.page.received.timestamp(id) {
                    received.insert(id.clone(), at);
                }
            }
            false
        });
        filter.since = (range.start > 0).then_some(range.start);
        let received: Vec<_> = received.into_iter().collect();
        record.range = range;
        record.page = page(
            record.page.relay.clone(),
            filter,
            record.page.shard.clone(),
            &received,
            record.at,
        );
    }

    /// The second through which held answers on `relay` cover every target of
    /// `filter` in a chain from second zero; the earliest such end over targets.
    /// A deletion record was built with each of its targets' authors.
    pub(in crate::engine) fn count_watermark(
        &self,
        relay: &str,
        filter: &NostrFilter,
    ) -> Option<u64> {
        if !stream(filter) || filter.since.is_some() || filter.until.is_some() {
            return None;
        }
        let key = target_key(filter)?;
        let held: Vec<_> = self
            .records
            .iter()
            .filter(|r| r.present && r.shard.is_none() && r.page.relay == relay)
            // Same stream except its targets: a `#p` zap page shares kinds and
            // tag count with a `#e` zap bucket and must never stand in for it.
            .filter(|r| {
                let f = &r.page.page_filter;
                target_key(f) == Some(key)
                    && f.kinds == filter.kinds
                    && (key == "authors" || f.authors == filter.authors)
                    && f.tags.len() == filter.tags.len()
                    && f.tags
                        .iter()
                        .all(|(k, v)| k == key || filter.tags.get(k) == Some(v))
            })
            .collect();
        let mut watermark: Option<u64> = None;
        for target in targets(filter, key)? {
            let mut ranges: Vec<_> = held
                .iter()
                .filter(|r| targets(&r.page.page_filter, key).is_some_and(|t| t.contains(target)))
                .map(|r| r.range.clone())
                .collect();
            ranges.sort_by_key(|r| r.start);
            let mut end = 0;
            for range in ranges {
                if range.start <= end {
                    end = end.max(range.end);
                }
            }
            if end == 0 {
                return None;
            }
            watermark = Some(watermark.map_or(end, |w| w.min(end)));
        }
        watermark
    }
}

impl Network {
    pub fn count_complete(
        &self,
        filter: &lava89_protocol::NostrFilter,
        store: &crate::store::Store,
    ) -> bool {
        let rs: Vec<_> = self
            .requests
            .values()
            .filter(|r| {
                crate::engine::network_limits::count_filter_matches(filter, &r.filter)
                    || self.unwatermarked(r).is_some_and(|w| {
                        crate::engine::network_limits::count_filter_matches(filter, &w)
                    })
            })
            .collect();
        !self.verifying
            && !rs.is_empty()
            && rs.iter().all(|r| {
                r.asked
                    && r.eose
                    && r.received.len() < r.page_limit
                    && r.received.iter().all(|id| store.get(id).is_some())
            })
    }
    /// The request's filter without its `since`, when that `since` came from a
    /// held watermark: the answer and the held chain together cover the total.
    fn unwatermarked(&self, r: &Request) -> Option<NostrFilter> {
        let since = r.filter.since?;
        let mut whole = r.filter.clone();
        whole.since = None;
        (self.answered.count_watermark(&r.relay, &whole)? >= since).then_some(whole)
    }
}

#[cfg(test)]
#[path = "network_answered_roundtrip_test.rs"]
mod roundtrip_tests;
#[cfg(test)]
#[path = "network_answered_counts_test.rs"]
mod tests;
#[cfg(test)]
#[path = "network_answered_totals_test.rs"]
mod totals_tests;
