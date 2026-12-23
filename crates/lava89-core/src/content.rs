//! Note text to display segments: text, links, media, mentions, quotes,
//! hashtags and custom emoji. Rendering never interprets HTML.

use lava89_protocol::{NostrEntity, decode_nip19, hashtag_break, hashtag_letter};

mod links;
mod noise;
pub(crate) use links::{link_label, web_reference};
pub use noise::looks_like_noise;
pub(crate) mod references;
#[cfg(test)]
#[path = "content/references_test.rs"]
mod references_test;

pub(crate) fn web_scheme_len(text: &str) -> Option<usize> {
    ["https://", "http://"].into_iter().find_map(|scheme| {
        text.get(..scheme.len())
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case(scheme))
            .then_some(scheme.len())
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Segment {
    Text(String),
    Link(String),
    Image(String),
    Video(String),
    Audio(String),
    Mention(String),
    Quote {
        id: String,
        relays: Vec<String>,
        reference: Option<String>,
    },
    Ref(String),
    Hashtag(String),
    Emoji {
        code: String,
        url: String,
    },
}

const IMAGE_EXT: [&str; 7] = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg"];
const VIDEO_EXT: [&str; 4] = [".mp4", ".webm", ".mov", ".m4v"];

pub(crate) fn media_kind(url: &str) -> Segment {
    let path = url.split(['?', '#']).next().unwrap_or(url).to_lowercase();
    if IMAGE_EXT.iter().any(|ext| path.ends_with(ext)) {
        Segment::Image(url.to_owned())
    } else if VIDEO_EXT.iter().any(|ext| path.ends_with(ext)) {
        Segment::Video(url.to_owned())
    } else if [".mp3", ".ogg", ".wav", ".m4a", ".flac", ".opus"]
        .iter()
        .any(|ext| path.ends_with(ext))
    {
        Segment::Audio(url.to_owned())
    } else {
        Segment::Link(url.to_owned())
    }
}

/// Links and references are ASCII; a hashtag may be any letters.
fn token_end(text: &str, hashtag: bool) -> usize {
    let ends: fn(char) -> bool = match hashtag {
        true => hashtag_break,
        false => |c| !c.is_ascii_graphic(),
    };
    text.find(|c: char| matches!(c, '<' | '>' | '"' | '\'') || ends(c))
        .unwrap_or(text.len())
}

/// Trailing punctuation usually belongs to the sentence, not the token.
fn trim_tail(token: &str, reference: bool) -> &str {
    let opens = token.matches('(').count();
    let mut closes = token.matches(')').count();
    let trim_bracket = reference && !token.contains('[');
    let mut end = token.len();
    while end > 0 {
        let last = token[..end].chars().next_back().unwrap_or(' ');
        let unbalanced_paren = last == ')' && closes > opens;
        if matches!(last, '.' | ',' | ';' | ':' | '!' | '?')
            || unbalanced_paren
            || (last == ']' && trim_bracket)
        {
            closes -= usize::from(last == ')');
            end -= last.len_utf8();
        } else {
            break;
        }
    }
    &token[..end]
}

fn starts_with(text: &str, prefix: &str) -> bool {
    text.get(..prefix.len())
        .is_some_and(|head| head.eq_ignore_ascii_case(prefix))
}

fn profile_prefix(text: &str) -> bool {
    starts_with(text, "npub1") || starts_with(text, "nprofile1")
}

fn reference_prefix(text: &str) -> bool {
    profile_prefix(text)
        || ["note1", "nevent1", "naddr1"]
            .into_iter()
            .any(|p| starts_with(text, p))
}

pub(crate) fn has_reference_prefix(text: &str) -> bool {
    text.contains('1')
        && text
            .match_indices(['n', 'N'])
            .any(|(at, _)| reference_prefix(&text[at..]))
}

pub(crate) fn decode_public(entity: &str) -> Option<NostrEntity> {
    reference_prefix(entity)
        .then(|| decode_nip19(entity))
        .flatten()
}

fn nostr_segment(entity: &str) -> Option<Segment> {
    Some(match decode_public(entity)? {
        NostrEntity::Npub(pubkey) => Segment::Mention(pubkey),
        NostrEntity::Nprofile(pointer) => Segment::Mention(pointer.pubkey),
        NostrEntity::Note(id) => Segment::Quote {
            id,
            relays: vec![],
            reference: Some(entity.to_owned()),
        },
        NostrEntity::Nevent(pointer) => Segment::Quote {
            id: pointer.id,
            relays: pointer.relays.unwrap_or_default(),
            reference: Some(entity.to_owned()),
        },
        NostrEntity::Naddr(_) => Segment::Ref(entity.to_ascii_lowercase()),
        _ => return None,
    })
}

fn may_contain_parts(content: &str) -> bool {
    content.bytes().any(|byte| matches!(byte, b':' | b'#')) || has_reference_prefix(content)
}

/// Splits `content` into segments. `emoji` maps NIP-30 shortcodes to URLs.
pub fn segments(content: &str, emoji: &[(String, String)]) -> Vec<Segment> {
    if !may_contain_parts(content) {
        return if content.is_empty() {
            vec![]
        } else {
            vec![Segment::Text(content.to_owned())]
        };
    }
    let mut out: Vec<Segment> = Vec::new();
    let mut text = String::new();
    let mut rest = content;
    let push_text = |out: &mut Vec<Segment>, text: &mut String| {
        if !text.is_empty() {
            out.push(Segment::Text(std::mem::take(text)));
        }
    };
    let mut at_word_start = true;
    let mut after_non_ascii = false;
    while let Some(ch) = rest.chars().next() {
        let web = if matches!(ch, 'h' | 'H') {
            web_scheme_len(rest)
        } else {
            None
        };
        let nostr = starts_with(rest, "nostr:");
        let bare = (at_word_start || after_non_ascii)
            && match ch {
                'n' | 'N' => reference_prefix(rest),
                '@' => profile_prefix(&rest[1..]),
                _ => false,
            };
        let candidate = web.is_some() || nostr || bare || (at_word_start && ch == '#');
        // Plain characters never scan the token suffix. Failed candidates
        // consume the whole token, so repeated invalid prefixes stay linear.
        let token = if candidate {
            &rest[..token_end(rest, ch == '#')]
        } else {
            ""
        };
        let mut trimmed = trim_tail(token, nostr || bare);
        if ch == '#' {
            // Closing marks such as 。 and 」 end the tag, as they do when tags are derived for publishing.
            trimmed =
                trimmed.trim_end_matches(|c: char| !(hashtag_letter(c) || matches!(c, '_' | '-')));
        }
        let found = if let Some(scheme_len) = web {
            (trimmed.len() > scheme_len)
                .then(|| web_reference(trimmed).unwrap_or_else(|| media_kind(trimmed)))
        } else if nostr {
            trimmed.get(6..).and_then(nostr_segment)
        } else if bare {
            nostr_segment(trimmed.strip_prefix('@').unwrap_or(trimmed))
        } else if at_word_start && ch == '#' && trimmed.len() > 1 {
            let tag = &trimmed[1..];
            tag.chars()
                .all(|c| hashtag_letter(c) || c == '_' || c == '-')
                .then(|| Segment::Hashtag(tag.to_owned()))
        } else if ch == ':' {
            custom_emoji(rest, emoji)
        } else {
            None
        };
        match found {
            Some(segment) => {
                let used = match &segment {
                    Segment::Emoji { code, .. } => code.len() + 2,
                    _ => trimmed.len(),
                };
                push_text(&mut out, &mut text);
                out.push(segment);
                rest = &rest[used..];
                at_word_start = false;
                after_non_ascii = false;
            }
            None if candidate => {
                text.push_str(token);
                rest = &rest[token.len()..];
                at_word_start = false;
                after_non_ascii = false;
            }
            None => {
                text.push(ch);
                rest = &rest[ch.len_utf8()..];
                at_word_start = hashtag_break(ch) || matches!(ch, '(' | '[' | '<' | '\'' | '"');
                after_non_ascii = !ch.is_ascii();
            }
        }
    }
    push_text(&mut out, &mut text);
    out
}

fn custom_emoji(rest: &str, emoji: &[(String, String)]) -> Option<Segment> {
    let inner = &rest[1..];
    let end = inner.find(':')?;
    let code = &inner[..end];
    let (_, url) = emoji.iter().find(|(name, _)| name == code)?;
    Some(Segment::Emoji {
        code: code.to_owned(),
        url: url.clone(),
    })
}
