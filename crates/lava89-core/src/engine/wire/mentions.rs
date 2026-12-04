//! Validate UI UTF-16 ranges; only selected people receive explicit p tags.
use super::actions::Mention;
use lava89_protocol::{NostrEntity, NostrTag, decode_nip19, encode_npub};

fn byte_at(text: &str, offset: usize) -> Option<usize> {
    let mut utf16 = 0;
    for (byte, ch) in text.char_indices() {
        if utf16 == offset {
            return Some(byte);
        }
        utf16 += ch.len_utf16();
    }
    (utf16 == offset).then_some(text.len())
}

pub(super) fn expand(text: &str, mentions: Vec<Mention>) -> (String, Vec<NostrTag>) {
    let mut ranges = mentions
        .into_iter()
        .take(128)
        .filter_map(|m| {
            let (start, end) = (byte_at(text, m.start)?, byte_at(text, m.end)?);
            if start >= end || text.get(start..end)? != m.label {
                return None;
            }
            let replacement = if m.label.starts_with('@') {
                Some(format!("nostr:{}", encode_npub(&m.pubkey).ok()?))
            } else {
                let raw = match m.label.get(..6) {
                    Some(prefix) if prefix.eq_ignore_ascii_case("nostr:") => &m.label[6..],
                    _ => &m.label,
                };
                let key = match decode_nip19(raw)? {
                    NostrEntity::Npub(key) => key,
                    NostrEntity::Nprofile(pointer) => pointer.pubkey,
                    _ => return None,
                };
                if key != m.pubkey {
                    return None;
                }
                None
            };
            Some((start, end, replacement, m.pubkey))
        })
        .collect::<Vec<_>>();
    ranges.sort_by_key(|r| (r.0, r.1));
    let mut out = String::new();
    let mut tags: Vec<NostrTag> = Vec::new();
    let mut at = 0;
    for (start, end, replacement, key) in ranges {
        if start < at {
            continue;
        }
        out.push_str(&text[at..start]);
        out.push_str(replacement.as_deref().unwrap_or(&text[start..end]));
        if !tags.iter().any(|tag| tag[1] == key) {
            tags.push(vec!["p".into(), key]);
        }
        at = end;
    }
    out.push_str(&text[at..]);
    (out, tags)
}
