//! Who reposted a note: kind 6 and 16 reposts, newest first, one member per author.
use super::hidden;
use crate::engine::{Engine, activity_data, rows, wire};
use serde_json::{Value, json};
use std::collections::BTreeSet;

pub(super) fn reposters(
    engine: &Engine,
    id: &str,
    account: Option<&str>,
    offset: usize,
    limit: usize,
) -> (Vec<Value>, Option<usize>) {
    let mut events = crate::engine::acts::reposts(&engine.store, id).collect::<Vec<_>>();
    events.sort_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
    let mut seen = BTreeSet::new();
    let members: Vec<_> = events
        .into_iter()
        .take(activity_data::MAX_EVENTS)
        .filter(|event| !hidden(engine, account, event) && seen.insert(event.pubkey.clone()))
        .collect();
    let next = (offset.saturating_add(limit) < members.len()).then_some(offset + limit);
    let rows = members
        .iter()
        .skip(offset)
        .take(limit)
        .map(|event| {
            json!({"kind":"reposters","key":event.pubkey,
                "author":wire::note::author(&rows::author_for(&engine.store,&event.pubkey,account)),
                "at":event.created_at.saturating_mul(1000),
                "act":wire::acts::act_ref(&engine.store,event,account)})
        })
        .collect();
    (rows, next)
}
