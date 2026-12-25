//! Kind 30023 rows, and the reader's own kind 30024 drafts, carry the parsed article (docs/articles-engine.md).
//! Others' drafts never get one: lava89 does not show a draft to anyone but its author.
use super::{Output, Session};
use crate::{article, store::Store};
use lava89_protocol::{AddressPointer, NostrEvent, encode_naddr};
use serde::Serialize;
use serde_json::{Value, json};

/// At most this many `t` topics per article.
const MAX_TOPICS: usize = 12;

#[derive(Serialize)]
pub struct Preview {
    pub req: String,
    pub blocks: Vec<PreviewBlock>,
    pub chars: u32,
}

#[derive(Serialize)]
pub struct PreviewBlock {
    /// One-based first source line; not projected onto published article rows.
    line: usize,
    #[serde(flatten)]
    block: article::Block,
}

/// Mention names as note rows show them: the profile label, or the npub.
fn parse(markdown: &str, tags: &[Vec<String>], store: &Store) -> article::Parsed {
    let emoji = tags
        .iter()
        .filter_map(|tag| lava89_protocol::custom_emoji_tag(tag))
        .take(256)
        .map(|e| (e.shortcode, e.url))
        .collect::<Vec<_>>();
    let name = |pubkey: &str| {
        let author = crate::engine::rows::author(store, pubkey);
        if author.name == author.pubkey {
            lava89_protocol::encode_npub(pubkey).unwrap_or_else(|_| pubkey.to_owned())
        } else {
            author.name
        }
    };
    let mut parsed = article::parse(
        markdown,
        &article::Context {
            emoji: &emoji,
            name: &name,
        },
    );
    parsed.resolve_references(store);
    parsed
}

fn tag<'a>(event: &'a NostrEvent, name: &str) -> Option<&'a str> {
    event
        .tags
        .iter()
        .find(|tag| tag.first().is_some_and(|key| key == name))
        .and_then(|tag| tag.get(1))
        .map(String::as_str)
}

/// The `article` field of a row, or `None` when the event is not an article this reader may see as one.
pub(super) fn project(event: &NostrEvent, store: &Store, account: Option<&str>) -> Option<Value> {
    let own = account == Some(event.pubkey.as_str());
    if !(event.kind == 30023 || event.kind == 30024 && own) {
        return None;
    }
    let identifier = tag(event, "d").unwrap_or_default();
    let relays = store
        .seen_on(&event.id)
        .into_iter()
        .filter_map(|url| crate::engine::settings::strict_relay(&url))
        .filter(|url| url.len() <= usize::from(u8::MAX))
        .take(3)
        .collect::<Vec<_>>();
    let address = encode_naddr(&AddressPointer {
        identifier: identifier.to_owned(),
        pubkey: event.pubkey.clone(),
        kind: event.kind,
        relays: (!relays.is_empty()).then_some(relays),
    })
    .ok()?;
    let mut topics: Vec<&str> = Vec::new();
    for topic in event
        .tags
        .iter()
        .filter(|tag| tag.first().is_some_and(|key| key == "t"))
        .filter_map(|tag| tag.get(1).map(|t| t.trim()))
    {
        if topics.len() < MAX_TOPICS && !topic.is_empty() && !topics.contains(&topic) {
            topics.push(topic);
        }
    }
    let parsed = parse(&event.content, &event.tags, store);
    let mut value = json!({"identifier":identifier,"address":address,
        "title":tag(event, "title").unwrap_or_default().trim(),"topics":topics,
        "chars":parsed.chars,"blocks":parsed.blocks});
    if let Some(summary) = tag(event, "summary")
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        value["summary"] = json!(summary);
    }
    if let Some(image) = tag(event, "image")
        .map(str::trim)
        .filter(|url| url.starts_with("https://") || url.starts_with("http://"))
    {
        value["image"] = json!(image);
    }
    if let Some(at) = tag(event, "published_at").and_then(|s| s.trim().parse::<u64>().ok()) {
        value["publishedAt"] = json!(at.saturating_mul(1000));
    }
    if own {
        value["source"] = json!(event.content);
        // The device holds a signed article before any relay answers: only a relay that served it proves it arrived.
        if store
            .seen_on(&event.id)
            .iter()
            .any(|url| url.starts_with("ws"))
        {
            value["relayed"] = json!(true);
        }
    }
    if event.kind == 30024 {
        value["draft"] = json!(true);
    }
    Some(value)
}

impl Session {
    /// The editor's preview: the same parse as a published article, names from the store.
    pub fn article_preview(req: String, markdown: &str, engine: &crate::engine::Engine) -> Output {
        let parsed = parse(markdown, &[], &engine.store);
        Output::ArticlePreview(Preview {
            req,
            blocks: parsed
                .blocks
                .into_iter()
                .zip(parsed.top_lines)
                .map(|(block, line)| PreviewBlock { line, block })
                .collect(),
            chars: parsed.chars,
        })
    }
}
