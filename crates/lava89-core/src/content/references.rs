use crate::store::Store;
use lava89_nips::address::Coordinate;
use lava89_protocol::{AddressPointer, NostrEntity, NostrEvent, encode_naddr};
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Kind {
    Note,
    Profile,
    Article,
    CustomFeed,
    Napplet,
    EmojiSet,
    Live,
    Community,
    List,
    Calendar,
    Item,
}

impl Kind {
    pub(crate) fn address(pointer: &AddressPointer) -> Self {
        match pointer.kind {
            0 if pointer.identifier.is_empty() => Self::Profile,
            30023 => Self::Article,
            31890 => Self::CustomFeed,
            15129 | 35129 => Self::Napplet,
            30030 => Self::EmojiSet,
            30311 => Self::Live,
            34550 => Self::Community,
            30000 | 30001 | 30003 => Self::List,
            31922 | 31923 => Self::Calendar,
            _ => Self::Item,
        }
    }
}

/// Decode a kind-0 NIP-19 pointer using the same rule for rows, links and composing.
pub(crate) fn profile_pointer(bech32: &str) -> Option<AddressPointer> {
    match super::decode_public(bech32)? {
        NostrEntity::Naddr(pointer) if Kind::address(&pointer) == Kind::Profile => Some(pointer),
        _ => None,
    }
}

pub(crate) fn profile_coordinate(value: &str) -> Option<Coordinate> {
    value.starts_with("0:").then_some(())?;
    Coordinate::parse(value).ok()
}

/// A hint-free NIP-19 pointer for a coordinate that appears only in tags.
pub(crate) fn profile_reference(address: &Coordinate) -> Option<String> {
    encode_naddr(&AddressPointer {
        kind: 0,
        pubkey: address.pubkey.clone(),
        identifier: String::new(),
        relays: None,
    })
    .ok()
}

pub(crate) fn profile_quotes(
    event: &NostrEvent,
) -> impl Iterator<Item = (Coordinate, Option<&str>)> {
    event.tags.iter().filter_map(|tag| {
        if tag.first()?.as_str() != "q" {
            return None;
        }
        Some((
            profile_coordinate(tag.get(1)?)?,
            tag.get(2).map(String::as_str),
        ))
    })
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Fallback {
    kind: Kind,
    #[serde(skip_serializing_if = "Option::is_none")]
    author: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Label {
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback: Option<Fallback>,
}

pub(crate) fn coordinate(pointer: &AddressPointer) -> Option<Coordinate> {
    Coordinate::parse(&format!(
        "{}:{}:{}",
        pointer.kind, pointer.pubkey, pointer.identifier
    ))
    .ok()
    // An article draft is read only in its author's own views.
    .filter(|c| c.kind != 30024)
}

pub(crate) fn tag<'a>(event: &'a NostrEvent, name: &str) -> Option<&'a str> {
    event
        .tags
        .iter()
        .find(|tag| tag.first().is_some_and(|key| key == name))
        .and_then(|tag| tag.get(1))
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
}

pub(crate) fn title(event: &NostrEvent) -> Option<&str> {
    ["title", "name"]
        .into_iter()
        .find_map(|key| tag(event, key))
}

/// What a reference says before its target is known: whose it is, or its own short id. Never a kind word with a
/// name ("Note · Mina"; owner, 2026-12-03 04:59 JST); the kind stays in `fallback` for the interface.
fn fallback(store: Option<&Store>, kind: Kind, pubkey: Option<&str>, bech32: &str) -> Label {
    let author = pubkey
        .and_then(|key| store?.profile(key))
        .and_then(|p| p.label().map(str::to_owned));
    let text = author
        .as_ref()
        .map_or_else(|| short_id(bech32), |name| format!("{name}: …"));
    Label {
        text,
        fallback: Some(Fallback { kind, author }),
    }
}

/// `note1abcdefgh…wxyz`: the reference itself, shortened.
fn short_id(bech32: &str) -> String {
    let chars: Vec<char> = bech32.chars().collect();
    if chars.len() <= 18 {
        return bech32.to_owned();
    }
    let head: String = chars[..12].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}…{tail}")
}

pub(crate) fn label(store: Option<&Store>, bech32: &str, covered: bool) -> Label {
    match super::decode_public(bech32) {
        Some(NostrEntity::Note(id)) => note_label(store, &id, bech32),
        Some(NostrEntity::Nevent(pointer)) => note_label(store, &pointer.id, bech32),
        Some(NostrEntity::Naddr(pointer)) => {
            let kind = Kind::address(&pointer);
            if kind == Kind::Profile {
                // Scoped quote state decides whether profile metadata may be shown.
                return fallback(None, kind, None, bech32);
            }
            if !covered
                && let Some(event) = store.and_then(|store| store.addressed(&coordinate(&pointer)?))
                && !lava89_protocol::has_content_warning(&event)
                && let Some(title) = title(&event)
            {
                return Label {
                    text: title.to_owned(),
                    fallback: None,
                };
            }
            fallback(store, kind, Some(&pointer.pubkey), bech32)
        }
        _ => fallback(store, Kind::Item, None, bech32),
    }
}

fn note_label(store: Option<&Store>, id: &str, bech32: &str) -> Label {
    let pubkey = store
        .and_then(|store| store.lease(id))
        .map(|event| event.pubkey_hex());
    fallback(store, Kind::Note, pubkey.as_deref(), bech32)
}

pub(crate) fn note_reference(id: &str, reference: Option<&str>) -> String {
    reference.map_or_else(
        || lava89_protocol::encode_note(id).unwrap_or_default(),
        str::to_owned,
    )
}
