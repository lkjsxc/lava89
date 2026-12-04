//! When a row took its place in a projected list. A collapsed repost stands where the repost put
//! it, so the list's order, its history bound and the time rail read that time, not the note's own.
use super::Query;
use crate::engine::{Engine, query};
use serde_json::{Value, json};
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

/// Retain the same ordinary members and merged placement, but discard the
/// notification-only note candidates before projecting their bodies.
pub(super) fn ordinary_ids(q: &crate::engine::protocol::Query, e: &Engine) -> HashSet<String> {
    let mut plain = q.clone();
    plain.filters.notifications = None;
    query::events(&e.store, &plain)
        .iter()
        .map(|event| event.id.clone())
        .collect()
}

/// Keeps the ordinary timeline notes, then inserts the identical notification rows, newest first.
pub(super) fn merge_news(
    out: &mut Vec<Value>,
    q: &Query,
    e: &Engine,
    horizon: Option<u64>,
    placed: &Placed,
) -> HashMap<String, super::notifications::Group> {
    let mut news = q.clone();
    news.source = "notifications".into();
    news.notifications = None;
    let ids: HashSet<_> = out
        .iter()
        .filter_map(|row| row["id"].as_str())
        .map(str::to_owned)
        .collect();
    let mut groups = HashMap::new();
    for group in super::notifications::index(&news, e, horizon) {
        if group.note_id().is_some_and(|id| ids.contains(id)) {
            continue;
        }
        out.push(group.placement());
        groups.insert(group.key.clone(), group);
    }
    out.sort_by_key(|row| std::cmp::Reverse(time(row, placed)));
    groups
}

/// Finish only the notification cards selected by the mixed timeline window.
pub(super) fn project_news(
    out: &mut [Value],
    q: &Query,
    e: &Engine,
    groups: &HashMap<String, super::notifications::Group>,
) {
    for row in out {
        if row["kind"] == "notification"
            && let Some(group) = row["key"].as_str().and_then(|key| groups.get(key))
        {
            *row = group.card(e, q.account.as_deref().unwrap_or(""));
            super::quote_state::settle_for_query(row, e, Some(q));
        }
    }
}

/// Keep a single key per visible placement, in the merged view's order.
pub(super) fn retain_members(out: &mut Vec<Value>, horizon: Option<u64>, placed: &Placed) {
    let mut keys = HashSet::new();
    out.retain(|row| {
        horizon.is_none_or(|at| time(row, placed).is_none_or(|time| time / 1000 >= at))
            && keys.insert(row["key"].clone())
    });
}

/// Apply the view's history bound and finish row state before slicing the window.
pub(super) fn settle_rows(
    out: &mut Vec<Value>,
    q: &Query,
    e: &Engine,
    horizon: Option<u64>,
    placed: &Placed,
) {
    retain_members(out, horizon, placed);
    settle_details(out, q, e);
}

pub(super) fn settle_details(out: &mut [Value], q: &Query, e: &Engine) {
    for row in out.iter_mut() {
        if row["kind"] == "notification" && row.get("actors").is_none() {
            continue;
        }
        super::quote_state::settle_for_query(row, e, Some(q));
        super::quote_state::unconfirmed(row, e, q.account.as_deref());
        // Profile rows are rebuilt here, including revealed notes and patches.
        if q.source == "profile"
            && q.show.as_deref() == Some("all")
            && let Some(fields) = row.as_object_mut()
        {
            fields.remove("repostedBy");
        }
        if !row["hidden"].is_object()
            && row["id"]
                .as_str()
                .is_some_and(|id| e.network.pending_event(id))
        {
            row["pending"] = json!(true);
            if row["id"]
                .as_str()
                .is_some_and(|id| e.network.connecting_event(id))
            {
                row["connecting"] = json!(true);
            }
        }
    }
}

#[cfg(test)]
#[path = "sources_place_test.rs"]
mod tests;
