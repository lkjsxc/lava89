use crate::store::Store;
use lkjstr_nips::address::Coordinate;
use lkjstr_protocol::{AddressPointer, NostrEntity, NostrEvent};
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Kind {
    Note,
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
    pub(crate) fn address(kind: u64) -> Self {
        match kind {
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

    // English fallback for clients that only read the original text field.
    fn english(self) -> &'static str {
        match self {
            Self::Note => "Note",
            Self::Article => "Article",
            Self::CustomFeed => "Custom feed",
            Self::Napplet => "Napplet",
            Self::EmojiSet => "Emoji set",
            Self::Live => "Live",
            Self::Community => "Community",
            Self::List => "List",
            Self::Calendar => "Calendar",
            Self::Item => "Item",
        }
    }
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

fn fallback(store: Option<&Store>, kind: Kind, pubkey: Option<&str>) -> Label {
    let author = pubkey
        .and_then(|key| store?.profile(key))
        .and_then(|p| p.label().map(str::to_owned));
    let text = author.as_ref().map_or_else(
        || kind.english().to_owned(),
        |name| format!("{} · {name}", kind.english()),
    );
    Label {
        text,
        fallback: Some(Fallback { kind, author }),
    }
}

pub(crate) fn label(store: Option<&Store>, bech32: &str, covered: bool) -> Label {
    match super::decode_public(bech32) {
        Some(NostrEntity::Note(id)) => note_label(store, &id),
        Some(NostrEntity::Nevent(pointer)) => note_label(store, &pointer.id),
        Some(NostrEntity::Naddr(pointer)) => {
            let kind = Kind::address(pointer.kind);
            if !covered
                && let Some(event) = store.and_then(|store| store.addressed(&coordinate(&pointer)?))
                && !lkjstr_protocol::has_content_warning(&event)
                && let Some(title) = title(&event)
            {
                return Label {
                    text: title.to_owned(),
                    fallback: None,
                };
            }
            fallback(store, kind, Some(&pointer.pubkey))
        }
        _ => fallback(store, Kind::Item, None),
    }
}

fn note_label(store: Option<&Store>, id: &str) -> Label {
    let pubkey = store
        .and_then(|store| store.lease(id))
        .map(|event| event.pubkey_hex());
    fallback(store, Kind::Note, pubkey.as_deref())
}

pub(crate) fn note_reference(id: &str, reference: Option<&str>) -> String {
    reference.map_or_else(
        || lkjstr_protocol::encode_note(id).unwrap_or_default(),
        str::to_owned,
    )
}
