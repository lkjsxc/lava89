//! Styled text to note segments: plain runs go through the note tokenizer (links, hashtags, mentions, quotes,
//! custom emoji), plus `nostr:naddr` references, which notes leave as text.
use super::emphasis::{Piece, Style, Tok};
use super::{Context, Inline};
use crate::content::{Segment, segments};
use lkjstr_protocol::{NostrEntity, decode_nip19};

/// Ideographs, kana and fullwidth forms: a soft line break between two of them joins without a space.
pub(super) fn is_cjk(c: char) -> bool {
    matches!(c as u32,
        0x2E80..=0x2FDF | 0x3000..=0x303F | 0x3040..=0x30FF | 0x31F0..=0x31FF | 0x3400..=0x4DBF
        | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0xFF00..=0xFFEF | 0x20000..=0x2FFFF)
}

/// http, https, mailto and nostr: addresses; every other scheme (javascript:, data:, relative) is refused.
pub(super) fn safe(url: &str) -> bool {
    let lower = url.get(..8).unwrap_or(url).to_ascii_lowercase();
    ["http://", "https://", "mailto:", "nostr:"]
        .iter()
        .any(|scheme| lower.starts_with(scheme) && url.len() > scheme.len())
        && !url.contains(|c: char| c.is_whitespace() || c.is_control())
}

pub(super) fn entity(name: &str) -> Option<char> {
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "nbsp" => '\u{a0}',
        _ => {
            let digits = name.strip_prefix('#')?;
            let code = match digits.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => digits.parse().ok()?,
            };
            if digits.is_empty() {
                return None;
            }
            char::from_u32(code)
                .filter(|c| *c != '\0')
                .unwrap_or('\u{fffd}')
        }
    })
}

pub(super) fn short(bech32: &str) -> String {
    match (
        bech32.get(..12),
        bech32.get(bech32.len().saturating_sub(4)..),
    ) {
        (Some(head), Some(tail)) if bech32.len() > 20 => format!("{head}\u{2026}{tail}"),
        _ => bech32.to_owned(),
    }
}

/// A nostr: entity as a mention or a reference; names are filled in by `finish`.
fn nostr(entity: &str, label: &str) -> Option<Inline> {
    Some(match decode_nip19(entity)? {
        NostrEntity::Npub(pubkey) => Inline::Mention {
            pubkey,
            name: String::new(),
        },
        NostrEntity::Nprofile(pointer) => Inline::Mention {
            pubkey: pointer.pubkey,
            name: String::new(),
        },
        NostrEntity::Note(_) | NostrEntity::Nevent(_) | NostrEntity::Naddr(_) => Inline::Ref {
            bech32: entity.to_owned(),
            text: if label.is_empty() {
                short(entity)
            } else {
                label.to_owned()
            },
        },
        _ => return None,
    })
}

/// A Markdown link or image: unsafe destinations keep only their label (or alt) as text.
pub(super) fn link(url: &str, label: &str, image: bool) -> Tok {
    let lower = url.get(..8).unwrap_or(url).to_ascii_lowercase();
    let web = lower.starts_with("http://") || lower.starts_with("https://");
    if safe(url) && (web || !image) {
        if let Some(entity) = url.get(6..).filter(|_| lower.starts_with("nostr:")) {
            if let Some(inline) = nostr(entity, label) {
                return Tok::Atom(inline);
            }
        } else {
            let text = if label.is_empty() { url } else { label };
            return Tok::Atom(Inline::Link {
                url: url.to_owned(),
                text: text.to_owned(),
            });
        }
    }
    Tok::Text(label.to_owned())
}

pub(super) fn plain(pieces: Vec<Piece>) -> String {
    let mut out = String::new();
    for piece in pieces {
        match piece {
            Piece::Styled(text, _) => out.push_str(&text),
            Piece::Atom(Inline::Link { text, .. } | Inline::Ref { text, .. }) => {
                out.push_str(&text)
            }
            Piece::Atom(_) => {}
        }
    }
    out
}

fn styled(text: String, style: Style) -> Inline {
    Inline::Text {
        text,
        mark: (style.mark > 0).then_some(style.mark),
        code: style.code,
        strike: style.strike,
    }
}

/// Splits out `nostr:naddr1...` references from text the note tokenizer left alone.
fn addresses(text: String, style: Style, out: &mut Vec<Inline>) {
    let mut rest = text.as_str();
    while let Some(at) = rest.find("nostr:naddr1") {
        let tail = &rest[at + 6..];
        let end = tail
            .find(|c: char| !c.is_ascii_alphanumeric())
            .unwrap_or(tail.len());
        match nostr(&tail[..end], "") {
            Some(inline) => {
                if at > 0 {
                    out.push(styled(rest[..at].to_owned(), style));
                }
                out.push(inline);
                rest = &tail[end..];
            }
            None => {
                out.push(styled(rest[..at + 6].to_owned(), style));
                rest = tail;
            }
        }
    }
    if !rest.is_empty() {
        out.push(styled(rest.to_owned(), style));
    }
}

fn convert(text: String, style: Style, cx: &Context, out: &mut Vec<Inline>) {
    if style.code {
        out.push(styled(text, style));
        return;
    }
    for part in segments(&text, cx.emoji) {
        match part {
            Segment::Text(text) => addresses(text, style, out),
            Segment::Link(url)
            | Segment::Image(url)
            | Segment::Video(url)
            | Segment::Audio(url) => out.push(Inline::Link {
                text: url.clone(),
                url,
            }),
            Segment::Mention(pubkey) => out.push(Inline::Mention {
                pubkey,
                name: String::new(),
            }),
            Segment::Quote { id, relays } => {
                let bech32 = if relays.is_empty() {
                    lkjstr_protocol::encode_note(&id)
                } else {
                    lkjstr_protocol::encode_nevent(&lkjstr_protocol::EventPointer {
                        id,
                        author: None,
                        kind: None,
                        relays: Some(relays.into_iter().take(3).collect()),
                    })
                }
                .unwrap_or_default();
                out.push(Inline::Ref {
                    text: short(&bech32),
                    bech32,
                })
            }
            Segment::Hashtag(tag) => out.push(Inline::Hashtag { tag }),
            Segment::Emoji { code, url } => out.push(Inline::Emoji { code, url }),
        }
    }
}

/// Merged runs of equal style, converted to segments, with mention names from the store.
pub(super) fn finish(pieces: Vec<Piece>, cx: &Context) -> Vec<Inline> {
    let mut merged: Vec<Piece> = Vec::new();
    for piece in pieces {
        match (merged.last_mut(), piece) {
            (Some(Piece::Styled(text, style)), Piece::Styled(more, next)) if *style == next => {
                text.push_str(&more)
            }
            (_, Piece::Styled(text, _)) if text.is_empty() => {}
            (_, piece) => merged.push(piece),
        }
    }
    let mut out: Vec<Inline> = Vec::new();
    for piece in merged {
        let mut parts = Vec::new();
        match piece {
            Piece::Styled(text, style) => convert(text, style, cx, &mut parts),
            Piece::Atom(inline) => parts.push(inline),
        }
        for part in parts {
            let part = match part {
                Inline::Mention { pubkey, .. } => Inline::Mention {
                    name: (cx.name)(&pubkey),
                    pubkey,
                },
                other => other,
            };
            match (out.last_mut(), part) {
                (
                    Some(Inline::Text {
                        text,
                        mark,
                        code,
                        strike,
                    }),
                    Inline::Text {
                        text: more,
                        mark: m,
                        code: c,
                        strike: s,
                    },
                ) if *mark == m && *code == c && *strike == s => text.push_str(&more),
                (_, part) => out.push(part),
            }
        }
    }
    out
}
