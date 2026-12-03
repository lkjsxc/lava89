//! NIP-25 and generic repost target admission, with a verified coordinate for replaceable IDs.
use crate::{
    engine::Engine,
    napplet::{MANIFEST_KINDS, Manifest},
};
use lava89_nips::address::Coordinate;
use lava89_protocol::NostrEvent;

#[derive(Clone)]
pub(in crate::engine::wire) enum Target {
    Address(Coordinate),
    Event { id: String, kind: u64 },
}
impl Target {
    pub(in crate::engine::wire) fn key(&self) -> String {
        match self {
            Self::Address(a) => a.to_string(),
            Self::Event { id, .. } => id.clone(),
        }
    }
    pub(super) fn kind(&self) -> u64 {
        match self {
            Self::Address(a) => a.kind.into(),
            Self::Event { kind, .. } => *kind,
        }
    }
    pub(super) fn event(&self, engine: &Engine) -> Option<crate::store::Event> {
        match self {
            Self::Address(a) => engine.store.addressed(a),
            Self::Event { id, .. } => engine.store.get(id),
        }
    }
    pub(in crate::engine::wire) fn of_manifest(m: &Manifest) -> Self {
        if m.kind == 5129 {
            return Self::Event {
                id: m.id.clone(),
                kind: m.kind,
            };
        }
        Self::Address(Coordinate {
            kind: m.kind as u16,
            pubkey: m.author.clone(),
            identifier: m.identifier.clone(),
        })
    }
}
fn last<'a>(event: &'a NostrEvent, name: &str) -> Option<&'a str> {
    event
        .tags
        .iter()
        .rev()
        .find(|tag| tag.first().is_some_and(|v| v == name))?
        .get(1)
        .map(String::as_str)
}
pub(in crate::engine::wire) fn target(engine: &Engine, reaction: &NostrEvent) -> Option<Target> {
    let kind = match last(reaction, "k") {
        Some(value) => Some(
            value
                .parse::<u64>()
                .ok()
                .filter(|k| MANIFEST_KINDS.contains(k))?,
        ),
        None => None,
    };
    let address = if let Some(value) = last(reaction, "a") {
        let a = Coordinate::parse(value).ok()?;
        if !matches!(a.kind, 15129 | 35129)
            || (a.kind == 35129 && a.identifier.is_empty())
            || a.identifier.len() > 255
            || kind.is_some_and(|k| k != u64::from(a.kind))
        {
            return None;
        }
        Some(a)
    } else {
        None
    };
    let id = last(reaction, "e").filter(|id| lava89_protocol::is_event_id(id));
    let known = id.and_then(|id| engine.store.get(id));
    let resolved = if let Some(event) = known {
        let manifest = Manifest::from_verified(&event).ok()?;
        if kind.is_some_and(|k| k != manifest.kind) {
            return None;
        }
        Some(Target::of_manifest(&manifest))
    } else {
        id.and_then(|id| {
            if engine.store.verified_deleted(id) || engine.store.verified_expired(id) {
                return None;
            }
            engine.napplet_revision_address(id).map(Target::Address)
        })
    };
    if let Some(a) = address {
        if resolved.as_ref().is_some_and(|t| t.key() != a.to_string()) {
            return None;
        }
        return Some(Target::Address(a));
    }
    if let Some(resolved) = resolved {
        if kind.is_some_and(|k| k != resolved.kind()) {
            return None;
        }
        return Some(resolved);
    }
    let id = id?;
    Some(Target::Event {
        id: id.into(),
        kind: kind?,
    })
}
