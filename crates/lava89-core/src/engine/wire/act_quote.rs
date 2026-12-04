//! Direct act notifications preserve one ordinary quote card of the target.
use crate::engine::Engine;
use serde_json::{Value, json};

pub(super) fn project(
    row: &mut Value,
    target: &mut Value,
    source: &mut Value,
    engine: &Engine,
    account: Option<&str>,
) {
    // The notification's context tree spends an edge on the act target.
    // Keep its first event quote separately from that shallow tree.
    let Some(quote) = source["quotes"]
        .as_array()
        .and_then(|quotes| quotes.iter().find(|quote| quote["address"].is_null()))
        .cloned()
    else {
        return;
    };
    source["quotes"] = json!([quote.clone()]);
    // The notification header already attributes the repost and carries its controls.
    if row["type"] == "repost"
        && let Some(fields) = source.as_object_mut()
    {
        fields.remove("repostedBy");
    }
    super::event_context::attach(
        source,
        engine,
        account,
        None,
        crate::engine::event_context::NOTIFICATION_DEPTH,
    );
    if source["cw"].is_null() {
        target["quote"] = quote;
    }
    if source["segments"].as_array().is_some_and(|segments| {
        segments.iter().all(|segment| {
            segment["k"] == "text"
                && segment["text"]
                    .as_str()
                    .is_some_and(|text| text.trim().is_empty())
        })
    }) {
        target["excerpt"] = json!("");
    }
    if let Some(at) = source["expiresAt"].as_u64() {
        row["expiresAt"] = json!(at.min(row["expiresAt"].as_u64().unwrap_or(u64::MAX)));
    }
}
