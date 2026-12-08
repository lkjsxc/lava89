//! A head resumed from cache with `since` owes the relay's older tail. Held
//! answers from an earlier session that adjoin the head already answer part of
//! it; the head then owes only what lies below them, or nothing when they reach
//! the filter's own start.
use super::*;

impl Ledger {
    /// The oldest second through which present restored pages for this exact
    /// source extend the interval a head covers from `since`, if they extend it.
    pub(in crate::engine) fn held_floor(
        &self,
        relay: &str,
        filter: &NostrFilter,
        shard: Option<&author_shards::Shard>,
        since: u64,
    ) -> Option<u64> {
        let family = family(filter);
        let shard = shard_key(shard);
        let pages: Vec<_> = self
            .pages()
            .filter(|r| r.page.relay == relay && r.family == family && r.shard == shard)
            .map(|r| r.range.clone())
            .collect();
        let mut floor = since;
        // Each step strictly lowers the floor, so it ends within pages.len() steps.
        while let Some(start) = pages
            .iter()
            .filter(|range| range.start < floor && floor <= range.end)
            .map(|range| range.start)
            .min()
        {
            floor = start;
        }
        (floor < since).then_some(floor)
    }
}

impl Network {
    /// The inclusive `until` a finished, non-full page still owes below it.
    /// A fresh page owes nothing; a cache-resumed head owes its cached boundary
    /// unless held answers adjoin it.
    pub(in crate::engine) fn owed_below(&self, r: &Request) -> Option<u64> {
        let boundary = r.cached_until?;
        let since = r.filter.since.unwrap_or(0);
        match self
            .answered
            .held_floor(&r.relay, &r.page_filter, r.shard.as_ref(), since)
        {
            Some(floor) if floor <= r.page_filter.since.unwrap_or(0) => None,
            // A held page starts one second above its oldest row, whose ties
            // it may have cut; the inclusive cursor re-reads that second.
            Some(floor) => Some(floor.saturating_sub(1).min(boundary)),
            None => Some(boundary),
        }
    }
}

#[cfg(test)]
#[path = "network_answered_tail_test.rs"]
mod tests;
