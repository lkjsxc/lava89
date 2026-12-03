//! Shared reply/notification reference projection. No recursive parent cards.
use super::{note, quote_state};
use crate::engine::{Engine, protocol::Query, rows};
use serde_json::{Value, json};

pub(super) fn project(
    e: &Engine,
    id: &str,
    account: Option<&str>,
    scope: Option<&Query>,
    embed: bool,
) -> Value {
    let event = e.store.get(id);
    let state = if e.store.verified_deleted(id) {
        "deleted"
    } else if e.store.verified_expired(id) {
        "expired"
    } else if let Some(event) = &event {
        if !crate::kinds::policy(event.kind).openable {
            "missing"
        } else if super::visibility::nested_hidden(e, account, event)
            || scope.is_some_and(|q| {
                crate::engine::visibility::reason(&e.store, q, event, &e.private_lists).is_some()
            })
        {
            "muted"
        } else {
            "ok"
        }
    } else if !e.queue.is_empty() {
        "loading"
    } else {
        match e.network.reference_lookup(id) {
            crate::engine::reference_lookup::State::Loading => "loading",
            crate::engine::reference_lookup::State::Missing => "missing",
            crate::engine::reference_lookup::State::Error => "error",
        }
    };
    let mut value = json!({"id":id,"state":state});
    if state == "ok"
        && let Some(event) = event
    {
        value["author"] = note::author(&rows::author_for(&e.store, &event.pubkey, account));
        let excerpt = note::excerpt_content(&event)
            .and_then(|text| text.lines().next())
            .unwrap_or_default()
            .chars()
            .take(160)
            .collect::<String>();
        value["excerpt"] = json!(excerpt);
        if embed {
            let model = match scope {
                Some(q) => rows::row_with_query(&e.store, &event, q, 0, &e.private_lists),
                None => rows::row_with_lists(&e.store, &event, account, 0, &e.private_lists),
            };
            let mut parent = note::note(&model, &e.store, account);
            quote_state::settle_inner(&mut parent, e, account, scope, false);
            value["note"] = parent;
        }
    }
    value
}

pub(super) fn reference(
    e: &Engine,
    id: &str,
    kind: &str,
    account: Option<&str>,
    scope: Option<&Query>,
) -> Value {
    let mut value = project(e, id, account, scope, true);
    if let Some(fields) = value.as_object_mut() {
        fields.remove("author");
        fields.remove("excerpt");
    }
    value["kind"] = json!(kind);
    value
}
