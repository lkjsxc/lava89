//! Resolve embedded placeholders when finite reference requests have settled.
use super::*;
use crate::engine::Engine;
use serde_json::Value;
pub(super) fn settle(row: &mut Value, e: &Engine, account: Option<&str>) {
    settle_inner(row, e, account, None, true);
    super::event_context::settle(
        row,
        e,
        account,
        None,
        crate::engine::event_context::FEED_DEPTH,
    );
}

pub(super) fn settle_for_query(row: &mut Value, e: &Engine, q: Option<&Query>) {
    let scope = q
        .filter(|q| q.source == "their-home")
        .and_then(Query::convert);
    settle_inner(
        row,
        e,
        q.and_then(|q| q.account.as_deref()),
        scope.as_ref(),
        true,
    );
    let depth = q
        .and_then(Query::convert)
        .map_or(crate::engine::event_context::FEED_DEPTH, |q| {
            crate::engine::event_context::depth(q.source)
        });
    super::event_context::settle(
        row,
        e,
        q.and_then(|q| q.account.as_deref()),
        scope.as_ref(),
        depth,
    );
}

pub(super) fn settle_inner(
    row: &mut Value,
    e: &Engine,
    account: Option<&str>,
    scope: Option<&crate::engine::protocol::Query>,
    embed: bool,
) {
    if row["hidden"].is_object() {
        return;
    }
    if let Some(id) = row["replyTo"]["id"].as_str().map(str::to_owned) {
        row["replyTo"] = super::reply_parent::project(e, &id, account, scope, embed);
    }
    super::counts::settle(row, e, account);
    super::acts::settle(row, e, account);
    if row["kind"] == "profile"
        && let Some(p) = row["author"]["pubkey"].as_str().map(str::to_owned)
    {
        super::counts::profile(row, e, &p);
    }
    if let Some(quotes) = row.get_mut("quotes").and_then(Value::as_array_mut) {
        for quote in quotes {
            if super::references::settle_address(quote, e, account, scope) {
                continue;
            }
            let Some(id) = quote["id"].as_str() else {
                continue;
            };
            let state = if e
                .store
                .get(id)
                .is_some_and(|event| !crate::kinds::policy(event.kind).openable)
            {
                "missing"
            } else if e.store.verified_deleted(id) {
                "deleted"
            } else if e.store.verified_expired(id) {
                "expired"
            } else if e
                .store
                .get(id)
                .is_some_and(|event| super::visibility::nested_hidden(e, account, &event))
            {
                "muted"
            } else if quote["state"] == "loading"
                && e.network.reference_lookup(id) == crate::engine::reference_lookup::State::Error
            {
                "error"
            } else if quote["state"] == "loading"
                && e.network.reference_lookup(id) == crate::engine::reference_lookup::State::Missing
            {
                "missing"
            } else {
                continue;
            };
            let place = quote.get("place").cloned();
            *quote = serde_json::json!({"id": id, "state": state});
            if let Some(place) = place {
                quote["place"] = place;
            }
        }
    }
    super::reference_cards::attach(row, e, account, scope);
    if let Some(note) = row.get_mut("note") {
        settle_inner(note, e, account, scope, embed);
    }
    if row["kind"] == "notification" {
        if row["note"].is_object() {
            row["source"] = row["note"].clone();
        }
        if let Some(id) = row["reference"]["id"].as_str().map(str::to_owned) {
            let kind = row["reference"]["kind"]
                .as_str()
                .unwrap_or("quote")
                .to_owned();
            if kind == "reply" && row["note"]["replyTo"]["id"] == id {
                let mut reference = row["note"]["replyTo"].clone();
                if let Some(fields) = reference.as_object_mut() {
                    fields.remove("author");
                    fields.remove("excerpt");
                }
                reference["kind"] = serde_json::json!(kind);
                row["reference"] = reference;
            } else {
                row["reference"] = super::reply_parent::reference(e, &id, &kind, account, scope);
            }
        }
    }
    let earliest = [
        row["replyTo"]["note"]["id"].as_str(),
        row["target"]["id"].as_str(),
    ]
    .into_iter()
    .flatten()
    .chain(
        row["quotes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|quote| quote["state"] == "ok")
            .filter_map(|quote| quote["id"].as_str()),
    )
    .filter_map(|id| e.store.expires_at(id).map(|at| at.saturating_mul(1000)))
    .chain(row["expiresAt"].as_u64())
    .chain(row["note"]["expiresAt"].as_u64())
    .chain(row["replyTo"]["note"]["expiresAt"].as_u64())
    .chain(row["reference"]["note"]["expiresAt"].as_u64())
    .min();
    if let Some(at) = earliest {
        row["expiresAt"] = serde_json::json!(at);
    }
}

pub(super) fn unconfirmed(row: &mut Value, e: &Engine, account: Option<&str>) {
    let unconfirmed = row["kind"] == "note"
        && !row["hidden"].is_object()
        && row["author"]["pubkey"].as_str() == account
        && row["id"]
            .as_str()
            .is_some_and(|id| e.network.note_unconfirmed(id));
    if unconfirmed {
        row["unconfirmed"] = Value::Bool(true);
    } else if let Some(fields) = row.as_object_mut() {
        fields.remove("unconfirmed");
    }
}

pub(super) fn home_delivery(row: &mut Value, e: &Engine, account: Option<&str>) {
    unconfirmed(row, e, account);
    if row["kind"] == "note"
        && !row["hidden"].is_object()
        && row["author"]["pubkey"].as_str() == account
    {
        sending_marks(row, e);
    }
}

/// A sending note's marks. While pending it names the page's draft key: the Worker draws the note at its
/// signature but reports the id after the durable checkpoint, and the key keeps draft and row one post.
pub(super) fn sending_marks(row: &mut Value, e: &Engine) {
    let id = row["id"].as_str().unwrap_or_default().to_owned();
    let pending = e.network.pending_event(&id);
    let connecting = pending && e.network.connecting_event(&id);
    let key = pending
        .then(|| e.network.note_outbox.draft_key(&id))
        .flatten();
    let Some(fields) = row.as_object_mut() else {
        return;
    };
    for (name, value) in [
        ("pending", pending.then_some(Value::Bool(true))),
        ("connecting", connecting.then_some(Value::Bool(true))),
        ("noteKey", key.map(|key| Value::String(key.into()))),
    ] {
        match value {
            Some(value) => fields.insert(name.into(), value),
            None => fields.remove(name),
        };
    }
}

impl Session {
    pub(super) fn settled_quote_patch(&mut self, sub: &str, e: &Engine) -> Vec<Value> {
        let query = self.queries.get(sub);
        let account = query.and_then(|q| q.account.as_deref());
        let Some(rows) = self.delivered.get_mut(sub) else {
            return vec![];
        };
        let mut ops = Vec::new();
        for row in rows {
            let before = row.clone();
            settle_for_query(row, e, query);
            if query.is_some_and(|q| q.source == "home") {
                home_delivery(row, e, account);
            }
            if before != *row {
                ops.push(serde_json::json!({"op":"update","row":row}));
            }
        }
        ops
    }
}
