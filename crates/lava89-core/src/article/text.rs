//! Styled text to note segments: plain runs go through the note tokenizer.
use super::emphasis::{Piece, Style, Tok};
use super::{Context, Inline};
use crate::content::{Segment, decode_public, link_label, references, segments, web_reference};
use lava89_protocol::NostrEntity;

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

/// A nostr: entity as a mention or a reference; names are filled in by `finish`.
fn nostr(entity: &str, label: &str) -> Option<Inline> {
    Some(match decode_public(entity)? {
        NostrEntity::Npub(pubkey) => Inline::Mention {
            pubkey,
            name: String::new(),
        },
        NostrEntity::Nprofile(pointer) => Inline::Mention {
            pubkey: pointer.pubkey,
            name: String::new(),
        },
        NostrEntity::Note(_) | NostrEntity::Nevent(_) | NostrEntity::Naddr(_) => {
            if label.is_empty() {
                reference(entity.to_owned())
            } else {
                Inline::Ref {
                    bech32: entity.to_owned(),
                    text: label.to_owned(),
                    fallback: None,
                    written: false,
                }
            }
        }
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
            if label.is_empty()
                && web
                && let Some(inline) = web_reference(url).and_then(inline_reference)
            {
                return Tok::Atom(inline);
            }
            return Tok::Atom(Inline::Link {
                url: url.to_owned(),
                bare: label.is_empty(),
                text: if label.is_empty() {
                    link_label(url)
                } else {
                    label.to_owned()
                },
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

fn inline_reference(part: Segment) -> Option<Inline> {
    let bech32 = match part {
        Segment::Written(text) => {
            return Some(Inline::Ref {
                bech32: text.to_ascii_lowercase(),
                text,
                fallback: None,
                written: true,
            });
        }
        Segment::Mention(pubkey) => {
            return Some(Inline::Mention {
                pubkey,
                name: String::new(),
            });
        }
        Segment::Ref(bech32) => bech32,
        Segment::Quote { id, reference, .. } => {
            references::note_reference(&id, reference.as_deref())
        }
        _ => return None,
    };
    Some(reference(bech32))
}

fn reference(bech32: String) -> Inline {
    let label = references::label(None, &bech32, false);
    Inline::Ref {
        bech32,
        text: label.text,
        fallback: label.fallback,
        written: false,
    }
}

fn convert(text: String, style: Style, cx: &Context, out: &mut Vec<Inline>) {
    if style.code {
        out.push(styled(text, style));
        return;
    }
    for part in segments(&text, cx.emoji) {
        match part {
            Segment::Text(text) => out.push(styled(text, style)),
            Segment::Link(url)
            | Segment::Image(url)
            | Segment::Video(url)
            | Segment::Audio(url) => out.push(Inline::Link {
                text: link_label(&url),
                url,
                bare: true,
            }),
            Segment::Hashtag(tag) => out.push(Inline::Hashtag { tag }),
            Segment::Emoji { code, url } => out.push(Inline::Emoji { code, url }),
            reference => out.extend(inline_reference(reference)),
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
