use super::security;
use lava89_protocol::external_post::{Text, x_handle};
use serde_json::Value;
use url::Url;

// Keep two posts plus their entities and metadata below the Worker response cap.
const TEXT_BYTES: usize = 8192;
const ENTITIES: usize = 16;

pub fn clean(value: &str, max_chars: usize) -> String {
    value.chars()
        .filter(|c| {
            (!c.is_control() || *c == '\n')
                && !matches!(c, '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
        .take(max_chars)
        .collect()
}

fn decode(value: &str) -> String {
    value
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

fn entity(kind: &str, value: &Value, source: &str) -> Option<Text> {
    let text = clean(&decode(source), 512);
    match kind {
        "urls" if source == value["url"].as_str()? => {
            let raw = value["expanded_url"].as_str().filter(|s| s.len() <= 512)?;
            let url = security::target(raw).ok()?.into();
            let text = value["display_url"]
                .as_str()
                .map(|s| clean(s, 200))
                .filter(|s| !s.is_empty())
                .unwrap_or(text);
            Some(Text::Link { text, url })
        }
        "user_mentions" => {
            let handle = x_handle(value["screen_name"].as_str()?)?;
            source
                .strip_prefix('@')?
                .eq_ignore_ascii_case(handle)
                .then(|| Text::Mention {
                    text,
                    url: format!("https://x.com/{handle}"),
                })
        }
        "hashtags" => {
            let tag = value["text"].as_str().filter(|s| s.len() <= 128)?;
            if !source.strip_prefix('#')?.eq_ignore_ascii_case(tag) {
                return None;
            }
            let mut url = Url::parse("https://x.com/hashtag/").ok()?;
            url.path_segments_mut().ok()?.pop_if_empty().push(tag);
            Some(Text::Hashtag {
                text,
                url: url.into(),
            })
        }
        _ => None,
    }
}

fn push_plain(parts: &mut Vec<Text>, value: &str) {
    let text = clean(&decode(value), TEXT_BYTES);
    if !text.is_empty() {
        parts.push(Text::Text { text });
    }
}

pub fn segments(post: &Value) -> Option<(Vec<Text>, bool)> {
    let note = &post["note_tweet"];
    let (source, field, mut partial) = if let Some(text) = note["text"].as_str() {
        (text, note, false)
    } else {
        (
            post["full_text"]
                .as_str()
                .or_else(|| post["text"].as_str())?,
            post,
            !note.is_null(),
        )
    };
    let cap = source.floor_char_boundary(TEXT_BYTES);
    partial |= cap < source.len();
    // Provider indices count Unicode code points. Keep the reply prefix, and omit the
    // attachment suffix only when X identifies the boundary.
    let offsets: Vec<_> = source[..cap]
        .char_indices()
        .map(|(at, _)| at)
        .chain(std::iter::once(cap))
        .collect();
    let boundary = |value: &Value| offsets.get(usize::try_from(value.as_u64()?).ok()?).copied();
    let end = boundary(&field["display_text_range"][1]).unwrap_or(cap);
    let mut spans = Vec::new();
    for kind in ["urls", "user_mentions", "hashtags"] {
        for value in field["entities"][kind]
            .as_array()
            .into_iter()
            .flatten()
            .take(ENTITIES)
        {
            let Some((start, stop)) =
                boundary(&value["indices"][0]).zip(boundary(&value["indices"][1]))
            else {
                continue;
            };
            if start < stop
                && stop <= end
                && let Some(part) = entity(kind, value, &source[start..stop])
            {
                spans.push((start, stop, part));
            }
        }
    }
    spans.sort_by_key(|(start, stop, _)| (*start, *stop));
    let mut parts = Vec::new();
    let mut cursor = 0;
    for (start, stop, part) in spans.into_iter().take(ENTITIES) {
        if start >= cursor {
            push_plain(&mut parts, &source[cursor..start]);
            parts.push(part);
            cursor = stop;
        }
    }
    push_plain(&mut parts, &source[cursor..end]);
    Some((parts, partial))
}
