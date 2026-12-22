//! Words of a Bluesky post: facets become links, mentions and tags; a shared page is named after them.
use super::{security, x_text::clean};
use lava89_protocol::external_post::Text;
use serde_json::Value;
use url::Url;

const TEXT_BYTES: usize = 8192;

/// Facets name byte ranges of the text; a range that is out of order or splits a character is left as words.
pub(super) fn text(record: &Value) -> Vec<Text> {
    let Some(source) = record["text"].as_str().filter(|s| s.len() <= TEXT_BYTES) else {
        return Vec::new();
    };
    let mut facets: Vec<(usize, usize, &Value)> = record["facets"]
        .as_array()
        .into_iter()
        .flatten()
        .take(32)
        .filter_map(|f| {
            let at = |k: &str| usize::try_from(f["index"][k].as_u64()?).ok();
            Some((at("byteStart")?, at("byteEnd")?, &f["features"][0]))
        })
        .collect();
    facets.sort_by_key(|f| f.0);
    let mut parts = Vec::new();
    let mut from = 0;
    for (start, end, feature) in facets {
        let (Some(before), Some(words)) = (source.get(from..start), source.get(start..end)) else {
            continue;
        };
        let Some(part) = linked(clean(words, 512), feature) else {
            continue;
        };
        if !before.is_empty() {
            parts.push(Text::Text {
                text: clean(before, TEXT_BYTES),
            });
        }
        parts.push(part);
        from = end;
    }
    let rest = clean(
        source.get(from..).unwrap_or_default().trim_end(),
        TEXT_BYTES,
    );
    if !rest.is_empty() {
        parts.push(Text::Text { text: rest });
    }
    parts
}

fn linked(text: String, feature: &Value) -> Option<Text> {
    if text.is_empty() {
        return None;
    }
    let link = |url: &str| Some(String::from(security::target(url).ok()?));
    match feature["$type"].as_str()? {
        "app.bsky.richtext.facet#link" => Some(Text::Link {
            url: link(feature["uri"].as_str().filter(|s| s.len() <= 1024)?)?,
            text,
        }),
        "app.bsky.richtext.facet#mention" => Some(Text::Mention {
            url: link(&format!(
                "https://bsky.app/profile/{}",
                feature["did"].as_str().filter(|d| d.starts_with("did:"))?
            ))?,
            text,
        }),
        "app.bsky.richtext.facet#tag" => {
            let mut url = Url::parse("https://bsky.app/hashtag/").ok()?;
            url.path_segments_mut()
                .ok()?
                .pop_if_empty()
                .push(feature["tag"].as_str().filter(|t| t.len() <= 256)?);
            Some(Text::Hashtag {
                url: url.into(),
                text,
            })
        }
        _ => None,
    }
}

/// A page the post shares is named after its words, unless they already link it.
pub(super) fn shared_page(embed: &Value, words: &[Text]) -> Option<Text> {
    let page = &embed["external"];
    let raw = page["uri"].as_str().filter(|s| s.len() <= 1024)?;
    let target = String::from(security::target(raw).ok()?);
    let named = words
        .iter()
        .any(|t| matches!(t, Text::Link { url, .. } if *url == target));
    let title = clean(page["title"].as_str()?, 200).trim().to_owned();
    (!named && !title.is_empty()).then(|| Text::Link {
        text: if words.is_empty() {
            title
        } else {
            format!("\n{title}")
        },
        url: target,
    })
}
