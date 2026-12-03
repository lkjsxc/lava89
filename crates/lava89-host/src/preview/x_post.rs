use super::{Preview, x_media, x_text};
use lava89_protocol::external_post::{
    Author, Content, ExternalPost, Post, State, XStatus, x_handle, x_id,
};
use serde_json::Value;

pub fn syndication(status: &XStatus<'_>, bytes: &[u8]) -> Option<ExternalPost> {
    let value: Value = serde_json::from_slice(bytes).ok()?;
    if let Some(state) = blocked(&value) {
        return Some(status.state(state));
    }
    if value["id_str"].as_str()? != status.id {
        return None;
    }
    let (primary, mut partial) = content(status, &value)?;
    let quote = value.get("quoted_tweet").and_then(|quote| {
        if blocked(quote).is_some() {
            return None;
        }
        let id = x_id(quote["id_str"].as_str()?)?;
        if id == status.id {
            return None;
        }
        let (quote, incomplete) = content(&XStatus { id, handle: None }, quote)?;
        partial |= incomplete;
        Some(quote)
    });
    partial |= value.get("quoted_tweet").is_some_and(|v| !v.is_null()) && quote.is_none();
    let reply_to_url = value["in_reply_to_status_id_str"]
        .as_str()
        .and_then(x_id)
        .map(|id| {
            let handle = value["in_reply_to_screen_name"].as_str().and_then(x_handle);
            XStatus { id, handle }.canonical()
        });
    Some(wrap(
        status,
        Post {
            content: primary,
            quote,
            reply_to_url,
        },
        partial,
    ))
}

fn blocked(value: &Value) -> Option<State> {
    if value["user"]["protected"] == true || value["withheld"] == true {
        return Some(State::Restricted);
    }
    if value["__typename"] != "TweetTombstone" {
        return None;
    }
    let reason = value["tombstone"]["text"]["text"]
        .as_str()
        .unwrap_or("")
        .to_ascii_lowercase();
    if [
        "protected account",
        "protected their posts",
        "posts are protected",
        "withheld",
        "age-restricted",
    ]
    .iter()
    .any(|s| reason.contains(s))
    {
        Some(State::Restricted)
    } else {
        Some(State::Unavailable)
    }
}

pub(super) fn clean(value: &Value, limit: usize) -> Option<String> {
    let cleaned = x_text::clean(value.as_str()?, limit).trim().to_owned();
    (!cleaned.is_empty()).then_some(cleaned)
}

fn content(status: &XStatus<'_>, value: &Value) -> Option<(Content, bool)> {
    let user = &value["user"];
    let handle = user["screen_name"].as_str().and_then(x_handle);
    let name = clean(&user["name"], 120);
    let avatar_url = user["profile_image_url_https"]
        .as_str()
        .and_then(x_media::local);
    let created_at = value["created_at"]
        .as_str()
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
        .and_then(|date| date.timestamp().try_into().ok());
    let (text, incomplete_text) = x_text::segments(value)?;
    let (media, incomplete_media) = x_media::stills(value);
    if text.iter().all(|part| part.label().trim().is_empty()) && media.is_empty() {
        return None;
    }
    let partial = incomplete_text
        || name.is_none()
        || handle.is_none()
        || avatar_url.is_none()
        || created_at.is_none()
        || incomplete_media;
    let known_handle = handle.or(status.handle);
    let author =
        (name.is_some() || known_handle.is_some() || avatar_url.is_some()).then(|| Author {
            name,
            handle: known_handle.map(str::to_owned),
            url: known_handle.map(|handle| format!("https://x.com/{handle}")),
            avatar_url,
        });
    let canonical = XStatus {
        id: status.id,
        handle: known_handle,
    }
    .canonical();
    Some((
        Content {
            url: canonical,
            author,
            text,
            media,
            created_at,
        },
        partial,
    ))
}

pub(super) fn wrap(status: &XStatus<'_>, post: Post, partial: bool) -> ExternalPost {
    let url = post.content.url.clone();
    let state = if partial {
        State::Partial(post)
    } else {
        State::Ready(post)
    };
    ExternalPost {
        url,
        ..status.state(state)
    }
}

pub fn preview(post: ExternalPost) -> Preview {
    let mut post = post;
    let (kind, title, description) = match &post.state {
        State::Ready(post) | State::Partial(post) => {
            let author = post.content.author.as_ref();
            let name = author.and_then(|a| a.name.as_deref());
            let handle = author.and_then(|a| a.handle.as_deref());
            let title = match (name, handle) {
                (Some(name), Some(handle)) => format!("{name} (@{handle})"),
                (Some(name), None) => name.to_owned(),
                (None, Some(handle)) => format!("@{handle}"),
                (None, None) => post.content.url.clone(),
            };
            let description: String = post
                .content
                .text
                .iter()
                .flat_map(|part| part.label().chars())
                .take(1000)
                .collect();
            ("post", title, description)
        }
        _ => {
            // Host answers are shared by id, so a missing post has no verified handle.
            if let Some(id) = post.url.rsplit('/').next().and_then(x_id) {
                post.url = format!("https://x.com/i/web/status/{id}");
            }
            ("link", String::new(), String::new())
        }
    };
    Preview {
        url: post.url.clone(),
        site_name: "X".into(),
        title,
        description,
        image_url: None,
        kind: kind.into(),
        post: Some(post),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn x_preview_uses_codepoint_entities_and_keeps_untrusted_output_inert() {
        let status = XStatus {
            id: "35",
            handle: Some("reader"),
        };
        let payload = json!({
            "id_str": "35",
            "created_at": "2026-12-03T00:00:00Z",
            "user": {"screen_name":"reader", "name":"reader\u{202e}", "profile_image_url_https":"https://pbs.twimg.com.evil.test/media/foo.png"},
            "text": "🌋 @aoi &lt;demo&gt; https://t.co/test",
            "entities":{
                "user_mentions":[{"indices":[2,6],"screen_name":"aoi"}],
                "urls":[{"indices":[20,37],"url":"https://t.co/test","expanded_url":"https://127.0.0.1/file"}],
            },
            "mediaDetails":[{"type":"photo","media_url_https":"https://pbs.twimg.com/../evil.svg"}],
            "quoted_tweet":{"id_str":"36","user":{"protected":true}, "text":"private body"},
        });
        let post =
            syndication(&status, payload.to_string().as_bytes()).unwrap_or_else(|| unreachable!());
        let State::Partial(post) = post.state else {
            unreachable!()
        };
        assert!(post.quote.is_none());
        assert!(post.content.media.is_empty());
        assert!(
            post.content
                .author
                .as_ref()
                .is_some_and(|a| a.name.as_deref() == Some("reader") && a.avatar_url.is_none())
        );
        let parts = serde_json::to_value(&post.content.text).unwrap_or_default();
        assert_eq!(
            parts[1],
            json!({"kind":"mention","text":"@aoi","url":"https://x.com/aoi"})
        );
        assert!(
            parts[2]["text"]
                .as_str()
                .is_some_and(|s| s.contains("<demo>"))
        );
        assert!(!parts.to_string().contains("127.0.0.1"));
    }
}
