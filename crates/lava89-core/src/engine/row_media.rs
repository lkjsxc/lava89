//! imeta can carry a media MIME type even when the URL has no file extension.
use crate::content::Segment;
use lava89_protocol::{ContentAttachmentKind, NostrEvent, embedded_media_attachments};
pub(super) fn attachments(event: &NostrEvent, parts: &mut Vec<Segment>) {
    for media in embedded_media_attachments(event) {
        let url = media.url;
        let part = match media.kind {
            ContentAttachmentKind::Image => Segment::Image(url.clone()),
            ContentAttachmentKind::Video => Segment::Video(url.clone()),
            ContentAttachmentKind::Audio => Segment::Audio(url.clone()),
            _ => continue,
        };
        if parts
            .iter()
            .any(|p| matches!(p,Segment::Image(s)|Segment::Video(s)|Segment::Audio(s) if *s==url))
        {
            continue;
        }
        if let Some(index) = parts
            .iter()
            .position(|p| matches!(p,Segment::Link(s) if *s==url))
        {
            parts[index] = part;
        } else {
            parts.push(part);
        }
    }
}

pub(super) fn media(event: &NostrEvent, url: String, kind: &str) -> super::rows::Segment {
    let tag = event.tags.iter().find(|t| {
        t.first().is_some_and(|s| s == "imeta") && t.iter().any(|s| s == &format!("url {url}"))
    });
    let field = |key: &str| {
        tag.and_then(|t| t.iter().find_map(|s| s.strip_prefix(key)))
            .map(str::to_owned)
    };
    let dim = field("dim ").and_then(|s| {
        s.split_once('x')
            .map(|(a, b)| (a.parse::<u32>().ok(), b.parse::<u32>().ok()))
    });
    super::rows::Segment::Media {
        sha256: lava89_protocol::media_delete::row_hash(&event.tags, &url),
        url,
        kind: kind.into(),
        width: dim.and_then(|d| d.0),
        height: dim.and_then(|d| d.1),
        alt: field("alt "),
    }
}
