//! Account-owned NIP-30 set authoring. All event construction is engine-owned.
use crate::store::{Event, Store};
use lava89_nips::address::Coordinate;
use lava89_protocol::{CustomEmoji, NostrEvent, UnsignedNostrEvent, is_pubkey};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Scope {
    #[default]
    Recent,
    Following,
    UsedByFollowing,
    Author {
        pubkey: String,
    },
    Mine,
}
impl Scope {
    pub(crate) fn valid(&self) -> bool {
        match self {
            Self::Author { pubkey } => is_pubkey(pubkey),
            _ => true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Draft {
    pub identifier: Option<String>,
    pub title: String,
    pub image: Option<String>,
    pub description: Option<String>,
    pub emojis: Vec<Emoji>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Emoji {
    pub code: String,
    pub url: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Mutation {
    Save { draft: Draft },
    Delete { reference: String },
}
#[derive(Debug, Deserialize)]
pub struct Request {
    #[serde(rename = "as")]
    pub account: String,
    pub change: Mutation,
}

fn coordinate(author: &str, identifier: &str) -> Result<Coordinate, &'static str> {
    if identifier.is_empty() || identifier.len() > 256 {
        return Err("invalid-emoji-set");
    }
    Coordinate::parse(&format!("30030:{author}:{identifier}")).map_err(|_| "invalid-emoji-set")
}
fn current(store: &Store, author: &str, tags: &[Vec<String>]) -> Option<Event> {
    let d = tags
        .iter()
        .find(|t| t.first().is_some_and(|s| s == "d"))?
        .get(1)?;
    store.addressed(&coordinate(author, d).ok()?)
}
fn generated(store: &Store, author: &str, title: &str, at: u64) -> Result<String, &'static str> {
    let slug: String = title
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .take(64)
        .collect();
    let slug = slug.trim_matches('-');
    let slug = if slug.is_empty() { "emoji-set" } else { slug };
    for offset in 0..64 {
        let id = format!("{slug}-{at:x}-{offset:x}");
        if store.addressed(&coordinate(author, &id)?).is_none() {
            return Ok(id);
        }
    }
    Err("too-large")
}
fn valid_image(url: &str) -> bool {
    url.len() <= 2048 && CustomEmoji::from_parts("image", url, None).is_some()
}
fn tags(draft: Draft, identifier: String) -> Result<Vec<Vec<String>>, &'static str> {
    let title = draft.title.trim();
    if title.is_empty() || title.len() > 256 {
        return Err("invalid-emoji-set");
    }
    if draft.emojis.len() > 400 {
        return Err("too-large");
    }
    let mut tags = vec![
        vec!["d".into(), identifier],
        vec!["title".into(), title.into()],
    ];
    if let Some(image) = draft.image.filter(|s| !s.is_empty()) {
        if !valid_image(&image) {
            return Err("invalid-emoji");
        }
        tags.push(vec!["image".into(), image]);
    }
    if let Some(description) = draft.description.filter(|s| !s.is_empty()) {
        if description.len() > 4096 {
            return Err("too-large");
        }
        tags.push(vec!["description".into(), description]);
    }
    let mut codes = BTreeSet::new();
    for emoji in draft.emojis {
        if emoji.code.len() > 64 || !valid_image(&emoji.url) {
            return Err("invalid-emoji");
        }
        let value =
            CustomEmoji::from_parts(&emoji.code, &emoji.url, None).ok_or("invalid-emoji")?;
        if !codes.insert(emoji.code) {
            return Err("emoji-duplicate");
        }
        tags.push(lava89_protocol::custom_emoji_tag_parts(&value));
    }
    Ok(tags)
}

pub(super) fn build(
    store: &Store,
    event: &mut UnsignedNostrEvent,
    change: Mutation,
) -> Result<Option<Event>, &'static str> {
    match change {
        Mutation::Save { draft } => {
            let identifier = match &draft.identifier {
                Some(id) => id.clone(),
                None => generated(store, &event.pubkey, &draft.title, event.created_at)?,
            };
            let coordinate = coordinate(&event.pubkey, &identifier)?;
            event.kind = 30030;
            event.tags = tags(draft, identifier)?;
            let previous = store.addressed(&coordinate);
            if let Some(previous) = &previous {
                event.created_at = event
                    .created_at
                    .max(previous.created_at.checked_add(1).ok_or("too-large")?);
            }
            Ok(previous)
        }
        Mutation::Delete { reference } => {
            let (address, _) = super::emoji_edit::lookup_reference(&reference)?;
            let coordinate = Coordinate::parse(&address).map_err(|_| "invalid-emoji-set")?;
            if coordinate.pubkey != event.pubkey {
                return Err("read-only");
            }
            let previous = store.addressed(&coordinate);
            if let Some(previous) = &previous {
                event.created_at = event.created_at.max(previous.created_at);
            }
            event.kind = 5;
            event.tags = vec![vec!["a".into(), address], vec!["k".into(), "30030".into()]];
            Ok(previous)
        }
    }
}

pub(super) fn stale(store: &Store, event: &NostrEvent, base: Option<&str>) -> bool {
    let previous = if event.kind == 30030 {
        current(store, &event.pubkey, &event.tags)
    } else if is_emoji_write(event.kind, &event.tags) && event.kind == 5 {
        event
            .tags
            .iter()
            .find(|t| t.first().is_some_and(|s| s == "a"))
            .and_then(|t| t.get(1))
            .and_then(|s| Coordinate::parse(s).ok())
            .and_then(|c| store.addressed(&c))
    } else {
        return false;
    };
    previous.as_ref().map(|e| e.id.as_str()) != base
}

pub(super) fn is_emoji_write(kind: u64, tags: &[Vec<String>]) -> bool {
    matches!(kind, 10030 | 30030)
        || kind == 5
            && tags.iter().any(|t| {
                t.first().is_some_and(|s| s == "a")
                    && t.get(1).is_some_and(|s| s.starts_with("30030:"))
            })
}

pub(crate) fn metadata(event: &NostrEvent, key: &str, max: usize) -> Option<String> {
    event
        .tags
        .iter()
        .take(4096)
        .find(|tag| tag.first().is_some_and(|s| s == key))
        .and_then(|tag| tag.get(1))
        .filter(|s| !s.is_empty() && s.len() <= max && (key != "image" || valid_image(s)))
        .cloned()
}
