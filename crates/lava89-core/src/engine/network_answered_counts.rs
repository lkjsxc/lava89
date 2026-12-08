//! Count watermarks: a relay that answered a count bucket (`#e` with reaction, zap
//! or ecash kinds) up to a second need not resend it after a reload, while every
//! event it sent is still held. A missing row voids the watermark; nothing is evicted.
use super::*;

pub(super) const MAX_COUNTS: usize = 64;

pub(super) fn stream(filter: &NostrFilter) -> bool {
    filter.tags.contains_key("e")
        && filter
            .kinds
            .as_ref()
            .is_some_and(|kinds| kinds.iter().any(|k| matches!(k, 7 | 9321 | 9735)))
}

/// A page ends at its upper bound; a count stream's answer ends at its EOSE.
pub(super) fn answered_range(r: &Request) -> Option<Range<u64>> {
    let range = r.answered_range()?;
    if !stream(&r.page_filter) {
        return Some(range);
    }
    let end = (r.page_answered_at? / 1000).saturating_add(1);
    (range.start < end).then_some(range.start..end)
}

impl Ledger {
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
        let held: Vec<_> = self
            .records
            .iter()
            .filter(|r| r.present && r.shard.is_none() && r.page.relay == relay)
            // Same stream except its targets: a `#p` zap page shares kinds and
            // tag count with a `#e` zap bucket and must never stand in for it.
            .filter(|r| {
                let f = &r.page.page_filter;
                stream(f)
                    && f.kinds == filter.kinds
                    && f.authors == filter.authors
                    && f.tags.len() == filter.tags.len()
                    && f.tags
                        .iter()
                        .all(|(k, v)| k == "e" || filter.tags.get(k) == Some(v))
            })
            .collect();
        let mut watermark: Option<u64> = None;
        for target in filter.tags.get("e")? {
            let mut ranges: Vec<_> = held
                .iter()
                .filter(|r| {
                    r.page
                        .page_filter
                        .tags
                        .get("e")
                        .is_some_and(|t| t.contains(target))
                })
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

#[cfg(test)]
#[path = "network_answered_counts_test.rs"]
mod tests;
