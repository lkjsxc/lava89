//! Keep the displayed event's identity and time, with the selected repost as its reading context.
use super::{Session, note};
use crate::engine::{Engine, acts, protocol::Query, query, rows, visibility};
use serde_json::{Value, json};

pub(super) fn rows(session: &Session, sub: &str, engine: &Engine, query: &Query) -> Vec<Value> {
    query::events_with_repost(&engine.store, query, &engine.private_lists)
        .into_iter()
        .filter_map(|(event, repost)| {
            // A missing target stays in the engine window for lookup without taking a row here.
            // A muted wrapper keeps its own covered slot: projected below as itself, with the
            // mute reason, its own time and key, and no aggregate (query_hidden::muted_repost).
            if repost.is_none()
                && acts::is_repost(event.kind)
                && !query::muted_repost(&engine.store, query, &event, &engine.private_lists)
            {
                return None;
            }
            let reason = repost.as_ref().and_then(|repost| {
                visibility::reason(&engine.store, query, repost, &engine.private_lists)
            });
            let mut row = session.project_event(sub, engine, query, &event, reason);
            if let Some(fields) = row.as_object_mut() {
                fields.remove("repostedBy");
            }
            if let Some(repost) = repost {
                row["repostedBy"] = json!({
                    "actors": [note::author(&rows::author_for(&engine.store, &repost.pubkey, query.account.as_deref()))],
                    "acts": [super::acts::act_ref(&engine.store, &repost, query.account.as_deref())],
                    "others": 0,
                    "at": repost.created_at.saturating_mul(1000),
                });
                if let Some(at) = engine.store.expires_at(&repost.id) {
                    let at = at
                        .saturating_mul(1000)
                        .min(row["expiresAt"].as_u64().unwrap_or(u64::MAX));
                    row["expiresAt"] = json!(at);
                }
            }
            Some(row)
        })
        .collect()
}
