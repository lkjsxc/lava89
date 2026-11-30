use super::{Segment, may_contain_parts, segments};

/// Machine payloads posted as notes: JSON documents, or long unbroken runs of
/// base64/hex (encrypted or binary data). Global hides them.
pub fn looks_like_noise(content: &str) -> bool {
    let text = content.trim();
    let json_like = (text.starts_with('{') && text.ends_with('}'))
        || (text.starts_with('[') && text.ends_with(']'));
    if json_like && serde_json::from_str::<serde_json::Value>(text).is_ok() {
        return true;
    }
    // Links, media and nostr references are content people post (an image
    // alone is a long URL with no spaces), so only the remaining text counts.
    let residue;
    let text = if may_contain_parts(text) {
        residue = segments(text, &[])
            .into_iter()
            .filter_map(|segment| match segment {
                Segment::Text(text) => Some(text),
                _ => None,
            })
            .collect::<String>();
        residue.trim()
    } else {
        text
    };
    if text.len() < 120 || text.contains(char::is_whitespace) {
        return false;
    }
    let encoded = text
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=' | '-' | '_' | '?'))
        .count();
    encoded * 100 >= text.chars().count() * 97
}
