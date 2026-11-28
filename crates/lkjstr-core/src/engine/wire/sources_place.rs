//! When a row took its place in a projected list. A collapsed repost stands where the repost put
//! it, so the list's order, its history bound and the time rail read that time, not the note's own.
use super::Query;
use crate::engine::{Engine, query};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// Milliseconds by note id, one entry per projected note at most. A row without one stands at its
/// own `at`.
pub(super) type Placed = HashMap<String, u64>;

pub(super) fn time(row: &Value, placed: &Placed) -> Option<u64> {
    row["id"]
        .as_str()
        .filter(|_| row["kind"] == "note")
        .and_then(|id| placed.get(id))
        .copied()
        .or_else(|| row["at"].as_u64())
}

/// Profile posts name the repost that selected each row.
pub(super) fn reposted(rows: &[Value], placed: &mut Placed) {
    for row in rows {
        if let (Some(id), Some(at)) = (row["id"].as_str(), row["repostedBy"]["at"].as_u64()) {
            placed.insert(id.to_owned(), at);
        }
    }
}

/// Keeps the ordinary timeline notes, then inserts the identical notification rows, newest first.
pub(super) fn merge_news(
    out: &mut Vec<Value>,
    q: &Query,
    e: &Engine,
    horizon: Option<u64>,
    placed: &Placed,
) {
    let mut plain = q.clone();
    plain.notifications = None;
    if let Some(converted) = plain.convert() {
        let ids: HashSet<_> = query::events(&e.store, &converted)
            .iter()
            .map(|event| event.id.clone())
            .collect();
        out.retain(|r| r["id"].as_str().is_some_and(|id| ids.contains(id)));
    }
    let mut news = q.clone();
    news.source = "notifications".into();
    news.notifications = None;
    for row in super::notifications::visible(&news, e, horizon) {
        if row["note"]["id"].is_string() && out.iter().any(|r| r["id"] == row["note"]["id"]) {
            continue;
        }
        out.push(row);
    }
    out.sort_by_key(|row| std::cmp::Reverse(time(row, placed)));
}

#[cfg(test)]
#[path = "sources_place_test.rs"]
mod tests;
