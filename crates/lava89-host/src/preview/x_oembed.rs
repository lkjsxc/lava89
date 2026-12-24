use super::{
    x_media,
    x_post::{clean, wrap},
    x_text,
};
use lava89_protocol::external_post::{
    Author, Content, ExternalPost, Media, MediaKind, Post, XStatus, x_handle,
};
use scraper::{ElementRef, Html, Selector};
use serde_json::Value;

pub fn parse(status: &XStatus<'_>, bytes: &[u8]) -> Option<ExternalPost> {
    let value: Value = serde_json::from_slice(bytes).ok()?;
    let url = url::Url::parse(value["url"].as_str()?).ok()?;
    let supplied = XStatus::from_url(&url)?;
    if supplied.id != status.id {
        return None;
    }
    let doc = Html::parse_fragment(value["html"].as_str()?);
    let selector = Selector::parse("blockquote > p").ok()?;
    let paragraph = doc.select(&selector).next()?;
    let source: String = paragraph
        .descendants()
        .filter_map(|node| {
            if node.value().as_element().is_some_and(|e| e.name() == "br") {
                return Some("\n");
            }
            let text = node.value().as_text()?;
            (!node
                .ancestors()
                .filter_map(ElementRef::wrap)
                .any(|node| matches!(node.value().name(), "script" | "style" | "template")))
            .then_some(&**text)
        })
        .collect();
    let text = x_text::clean(&source, 2000).trim().to_owned();
    if text.is_empty() {
        return None;
    }
    let author_url = value["author_url"]
        .as_str()
        .and_then(|raw| url::Url::parse(raw).ok());
    let handle = supplied
        .handle
        .or_else(|| {
            let url = author_url.as_ref()?;
            matches!(url.host_str()?, "x.com" | "twitter.com").then_some(())?;
            x_handle(url.path_segments()?.next()?)
        })
        .or(status.handle);
    let url = XStatus {
        id: status.id,
        handle,
    }
    .canonical();
    let author = Author {
        name: clean(&value["author_name"], 120),
        handle: handle.map(str::to_owned),
        url: handle.map(|h| format!("https://x.com/{h}")),
        avatar_url: None,
    };
    let media = value["thumbnail_url"]
        .as_str()
        .and_then(x_media::local)
        .map(|url| Media {
            kind: MediaKind::Image,
            url,
            width: None,
            height: None,
            alt: None,
        });
    let content = Content {
        url,
        author: Some(author),
        text: vec![lava89_protocol::external_post::Text::Text { text }],
        media: media.into_iter().collect(),
        created_at: None,
    };
    Some(wrap(
        status,
        Post {
            content,
            quote: None,
            reply_to_url: None,
        },
        true,
    ))
}
