//! A full selector may have older results. Advance no further than its oldest retained result.
use crate::engine::{Engine, activity_data};
use std::collections::HashSet;
pub(super) fn frontier(engine: &Engine, account: &str, until: u64) -> Option<u64> {
    let authors = activity_data::follows(engine, account);
    let mut frontier = None;
    let mut include = |at: u64| frontier = Some(frontier.map_or(at, |old: u64| old.max(at)));
    for chunk in authors.chunks(400) {
        let authors: HashSet<_> = chunk.iter().cloned().collect();
        let events = engine.store.feed(&crate::store::Query {
            authors: Some(authors.clone()),
            kinds: vec![1, 6, 7, 16, 1111],
            until: Some(until),
            limit: activity_data::LIMIT as usize,
            ..Default::default()
        });
        if events.len() == activity_data::LIMIT as usize
            && let Some(last) = events.last()
        {
            include(last.created_at);
        }
        let query = crate::store::Query {
            kinds: vec![9735],
            until: Some(until),
            limit: engine.store.len(),
            ..Default::default()
        };
        let receipts: Vec<_> = engine
            .store
            .feed_iter_since(&query, None)
            .filter(|e| {
                e.tags.iter().any(|t| {
                    t.first().is_some_and(|k| k == "P")
                        && t.get(1).is_some_and(|pk| authors.contains(pk))
                })
            })
            .take(activity_data::LIMIT as usize)
            .collect();
        if receipts.len() == activity_data::LIMIT as usize
            && let Some(last) = receipts.last()
        {
            include(last.created_at);
        }
    }
    frontier
}

pub(super) fn next(
    engine: &Engine,
    account: &str,
    cursor: &activity_data::Cursor,
    now: u64,
) -> Option<activity_data::Cursor> {
    let until = cursor.at.min(now) / 1000;
    let at = frontier(engine, account, until)?;
    let next = if at >= until { at.checked_sub(1)? } else { at };
    Some(activity_data::Cursor {
        at: next.saturating_mul(1000),
        key: String::new(),
    })
}
