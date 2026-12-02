//! One public NIP-51 membership change; ciphertext and unknown tags stay opaque.
#[path = "emoji_authority.rs"]
mod authority;
use lava89_nips::address::Coordinate;
use lava89_protocol::{CustomEmoji, NostrEntity, UnsignedNostrEvent, decode_nip19};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Change {
    Emoji {
        code: String,
        url: String,
        address: Option<String>,
    },
    Set {
        reference: String,
    },
}
impl Change {
    pub(super) fn tag(&self) -> Result<Vec<String>, &'static str> {
        match self {
            Self::Emoji { code, url, address } => {
                if code.len() > 64 || url.len() > 2048 {
                    return Err("invalid-emoji");
                }
                let address = address.as_deref().map(set_reference).transpose()?;
                let emoji =
                    CustomEmoji::from_parts(code, url, address.as_ref().map(|a| a.0.as_str()))
                        .ok_or("invalid-emoji")?;
                Ok(lava89_protocol::custom_emoji_tag_parts(&emoji))
            }
            Self::Set { reference } => {
                let (address, relay) = set_reference(reference)?;
                let mut tag = vec!["a".into(), address];
                if let Some(relay) = relay {
                    tag.push(relay);
                }
                Ok(tag)
            }
        }
    }
}

/// Coordinates, NIP-19 references and the app's public /a/naddr links share validation.
pub(super) fn set_reference(raw: &str) -> Result<(String, Option<String>), &'static str> {
    let (address, hints) = lookup_reference(raw)?;
    Ok((address, hints.into_iter().next()))
}

pub(crate) fn lookup_reference(raw: &str) -> Result<(String, Vec<String>), &'static str> {
    if raw.len() > 4096 {
        return Err("invalid-emoji-set");
    }
    let raw = raw.trim();
    let link = url::Url::parse(raw)
        .ok()
        .filter(|url| matches!(url.scheme(), "http" | "https"));
    let reference = if let Some(url) = &link {
        let path = url.path().trim_matches('/');
        path.strip_prefix("a/")
            .filter(|value| !value.contains('/'))
            .ok_or("invalid-emoji-set")?
    } else {
        raw.strip_prefix("nostr:").unwrap_or(raw)
    };
    let (address, relay) = if reference.starts_with("30030:") {
        (reference.to_owned(), vec![])
    } else {
        let Some(NostrEntity::Naddr(pointer)) = decode_nip19(reference) else {
            return Err("invalid-emoji-set");
        };
        (
            format!("{}:{}:{}", pointer.kind, pointer.pubkey, pointer.identifier),
            pointer
                .relays
                .into_iter()
                .flatten()
                .filter_map(|url| super::settings::strict_relay(&url))
                .take(8)
                .collect(),
        )
    };
    let coordinate = Coordinate::parse(&address).map_err(|_| "invalid-emoji-set")?;
    if coordinate.kind != 30030
        || coordinate.identifier.is_empty()
        || coordinate.identifier.len() > 256
        || !lava89_protocol::is_pubkey(&coordinate.pubkey)
    {
        return Err("invalid-emoji-set");
    }
    Ok((coordinate.to_string(), relay))
}

/// Called only after the edit's fresh relay reads have drained their verification work.
pub(super) fn edit(
    engine: &super::Engine,
    event: &mut UnsignedNostrEvent,
    change: &Change,
    on: bool,
) -> Result<(), &'static str> {
    let tag = change.tag()?;
    event.kind = 10030;
    if let Some(previous) = engine.store.replaceable(&event.pubkey, 10030) {
        event.tags.clone_from(&previous.tags);
        event.content.clone_from(&previous.content);
    }
    let same = |old: &Vec<String>| {
        old.first() == tag.first()
            && old.get(1) == tag.get(1)
            && (tag[0] != "emoji" || old.get(2) == tag.get(2))
    };
    if on {
        if event.tags.iter().any(same) {
            return Err("emoji-duplicate");
        }
        let limit = if tag[0] == "emoji" { 400 } else { 32 };
        if event.tags.len() >= 4096
            || event
                .tags
                .iter()
                .filter(|old| old.first() == tag.first())
                .count()
                >= limit
        {
            return Err("too-large");
        }
        event.tags.push(tag);
    } else {
        event.tags.retain(|old| !same(old));
    }
    Ok(())
}

impl super::Engine {
    pub(super) fn retry_emoji_edit(&mut self, req: String, account: String, id: String, now: u64) {
        let Some(event) = self
            .store
            .replaceable(&account, 10030)
            .filter(|event| event.id == id)
        else {
            self.error(Some(req), "stale-list");
            return;
        };
        if !self.network.can_stage_publication(&id) {
            self.error(Some(req), "list-edit-pending");
            return;
        }
        let routes = self.publication_routes(&event);
        self.outgoing.push(super::protocol::Output::PublishSigned {
            req: req.clone(),
            id,
        });
        self.network.publish(req, (*event).clone(), routes, now);
    }
}
