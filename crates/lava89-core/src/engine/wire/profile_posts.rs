//! Keep the displayed event's identity and time, with the selected repost as its reading context.
//! Order, edges and window range read keys alone; only the window's rows need note bodies.
use super::{
    Query, Session, note, people,
    sources_place::{self, Placed},
};
use crate::engine::{Engine, acts, protocol as p, query, rows, visibility, weights::Weights};
use crate::store::Event;
use serde_json::{Value, json};
use std::collections::HashMap;

impl Session {
    /// The profile head, then its posts: all of them as keys, or the window's rows in full.
    pub(super) fn profile_post_rows(
        &self,
        sub: &str,
        e: &Engine,
        q: &Query,
        horizon: Option<u64>,
        windowed: bool,
    ) -> (Vec<Value>, Placed) {
        let mut placed = Placed::new();
        let Some(converted) = q.convert() else {
            return (vec![], placed);
        };
        let account = q.account.as_deref();
        let target = converted.target.as_deref().or(account).unwrap_or("");
        let weight = Weights::new(&e.store, &e.private_lists, account).person(target);
        let head = people::profile(e, target, account, weight);
        let mut posts = HashMap::new();
        let mut out = Vec::new();
        for (event, repost) in query::events_with_repost(&e.store, &converted, &e.private_lists) {
            // A missing target stays in the engine window for lookup without taking a row here.
            // A muted wrapper keeps its own covered slot: projected below as itself, with the
            // mute reason, its own time and key, and no aggregate (query_hidden::muted_repost).
            if repost.is_none()
                && acts::is_repost(event.kind)
                && !query::muted_repost(&e.store, &converted, &event, &e.private_lists)
            {
                continue;
            }
            if let Some(repost) = &repost {
                placed.insert(event.id.clone(), repost.created_at.saturating_mul(1000));
            }
            out.push(json!({"kind":"note","key":event.id,"id":event.id,"at":event.created_at.saturating_mul(1000)}));
            posts.insert(event.id.clone(), (event, repost));
        }
        sources_place::retain_members(&mut out, horizon, &placed);
        out.insert(0, head);
        if !windowed {
            return (out, placed);
        }
        let (start, end) = self.source_range(sub, e, &out);
        let head = out[0].take();
        let mut rows: Vec<_> = out
            .iter()
            .take(end)
            .skip(start.max(1))
            .filter_map(|row| posts.get(row["id"].as_str()?))
            .map(|(event, repost)| self.profile_post(sub, e, &converted, event, repost.as_ref()))
            .collect();
        sources_place::settle_details(&mut rows, q, e);
        rows.insert(0, head);
        (rows, placed)
    }

    fn profile_post(
        &self,
        sub: &str,
        engine: &Engine,
        query: &p::Query,
        event: &Event,
        repost: Option<&Event>,
    ) -> Value {
        let account = query.account.as_deref();
        let reason = repost.and_then(|repost| {
            visibility::reason(&engine.store, query, repost, &engine.private_lists)
        });
        let mut row = self.project_event(sub, engine, query, event, reason);
        if let Some(fields) = row.as_object_mut() {
            fields.remove("repostedBy");
        }
        if let Some(repost) = repost {
            row["repostedBy"] = json!({
                "actors": [note::author(&rows::author_for(&engine.store, &repost.pubkey, account))],
                "acts": [super::acts::act_ref(&engine.store, repost, account)],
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
        row
    }
}
#[cfg(test)]
#[path = "profile_posts_test.rs"]
mod tests;
