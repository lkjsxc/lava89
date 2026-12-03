//! The normal note projection carries the signed manifest, not a second view.
use crate::napplet::Manifest;
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

pub(super) fn project(event: &NostrEvent) -> Option<Value> {
    if !crate::napplet::MANIFEST_KINDS.contains(&event.kind) {
        return None;
    }
    let manifest = Manifest::from_verified(event).ok()?;
    let mut value = json!(manifest);
    if let Some(version) = event
        .tags
        .iter()
        .find(|tag| tag.first().is_some_and(|key| key == "version"))
        .and_then(|tag| tag.get(1))
        .filter(|v| !v.trim().is_empty() && v.len() <= 128)
    {
        value["version"] = json!(version);
    }
    Some(value)
}

// Reactions on a manifest are scoped to its canonical coordinate; reposts remain exact.
pub(super) fn deletion_targets(
    engine: &crate::engine::Engine,
    account: &str,
    id: String,
    of: Option<String>,
    emoji: Option<String>,
    url: Option<String>,
) -> Vec<String> {
    let ids = if matches!(of.as_deref(), Some("reaction" | "repost")) {
        let reaction = of.as_deref() == Some("reaction");
        (if reaction {
            engine.store.reactions(&id)
        } else {
            engine.store.referencing(&id)
        })
        .into_iter()
        .filter(|e| {
            e.pubkey == account
                && (reaction || crate::engine::acts::target(e).as_deref() == Some(id.as_str()))
                && (if reaction {
                    e.kind == 7
                } else {
                    matches!(e.kind, 6 | 16)
                })
                && emoji.as_ref().is_none_or(|v| {
                    crate::reactions::label(v) == crate::reactions::label(&e.content)
                })
                && (!reaction
                    || url.as_deref().is_none_or(|url| {
                        crate::reactions::image_url(e).as_deref().unwrap_or("") == url
                    }))
        })
        .map(|e| e.id.clone())
        .collect::<Vec<_>>()
    } else {
        vec![id]
    };
    ids
}
