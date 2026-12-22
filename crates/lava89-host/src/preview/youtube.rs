//! YouTube videos through the official oEmbed endpoint: about 1 KiB of JSON instead of a 1.5 MB watch page whose
//! Open Graph tags lie beyond the page budget (owner Post 346460: YouTube links drew as bare links).
use super::{
    Preview,
    fetch::{Body, DEADLINE, Network},
};
use lava89_protocol::external_post::{
    Author, Content, ExternalPost, Media, MediaKind, Post, RESPONSE_LIMIT, State, Text,
};
use lava89_protocol::youtube::YouTubeVideo;
use serde_json::Value;
use url::Url;

pub fn oembed(video: &YouTubeVideo) -> Option<Url> {
    let watch = format!("https://www.youtube.com/watch?v={}", video.id);
    Url::parse_with_params(
        "https://www.youtube.com/oembed",
        [("format", "json"), ("url", watch.as_str())],
    )
    .ok()
}

/// The answer for a video link, or None for every other link.
pub(super) async fn lookup(network: &Network, url: &Url) -> Option<Preview> {
    let video = YouTubeVideo::from_url(url)?;
    Some(
        tokio::time::timeout(DEADLINE, preview(network, &video))
            .await
            .unwrap_or_else(|_| answer(video.state(State::Unavailable))),
    )
}

async fn preview(network: &Network, video: &YouTubeVideo) -> Preview {
    let mut budget = RESPONSE_LIMIT;
    let mut redirects = 0;
    let post = match oembed(video) {
        Some(endpoint) => network
            .get(endpoint, &mut budget, &mut redirects, Body::Provider)
            .await
            .ok()
            .and_then(|(_, _, bytes)| post(video, &bytes)),
        None => None,
    };
    answer(post.unwrap_or_else(|| video.state(State::Unavailable)))
}

pub(super) fn text(value: &Value, limit: usize) -> Option<String> {
    let s: String = value
        .as_str()?
        .chars()
        .filter(|c| !c.is_control())
        .take(limit)
        .collect();
    let s = s.trim();
    (!s.is_empty()).then(|| s.to_owned())
}

pub(super) fn on(value: &Value, hosts: &[&str]) -> Option<String> {
    let url = Url::parse(value.as_str()?).ok()?;
    (url.scheme() == "https" && hosts.contains(&url.host_str()?) && url.port().is_none())
        .then(|| url.to_string())
}

pub fn post(video: &YouTubeVideo, bytes: &[u8]) -> Option<ExternalPost> {
    let v: Value = serde_json::from_slice(bytes).ok()?;
    let title = text(&v["title"], 300)?;
    let name = text(&v["author_name"], 120);
    let url = on(&v["author_url"], &["www.youtube.com", "youtube.com"]);
    // The poster comes from YouTube's still host only; hqdefault always exists for a public video.
    let poster = on(&v["thumbnail_url"], &["i.ytimg.com"])
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", video.id));
    // hqdefault letterboxes into 4:3; the card frames the picture itself, 16:9 or a Short's tall frame.
    let (width, height) = if video.short { (270, 480) } else { (480, 270) };
    let content = Content {
        url: video.canonical(),
        author: (name.is_some() || url.is_some()).then_some(Author {
            name,
            handle: None,
            url,
            avatar_url: None,
        }),
        text: vec![Text::Text {
            text: title.clone(),
        }],
        media: vec![Media {
            kind: MediaKind::Video,
            url: poster,
            width: Some(width),
            height: Some(height),
            alt: Some(title),
        }],
        created_at: None,
    };
    Some(video.state(State::Ready(Post {
        content,
        quote: None,
        reply_to_url: None,
    })))
}

pub fn answer(post: ExternalPost) -> Preview {
    let (kind, title, description, image_url) = match &post.state {
        State::Ready(p) | State::Partial(p) => (
            "post",
            p.content.text.first().map(|t| t.label().to_owned()),
            p.content.author.as_ref().and_then(|a| a.name.clone()),
            p.content.media.first().map(|m| m.url.clone()),
        ),
        _ => ("link", None, None, None),
    };
    Preview {
        url: post.url.clone(),
        site_name: "YouTube".into(),
        title: title.unwrap_or_default(),
        description: description.unwrap_or_default(),
        image_url,
        kind: kind.into(),
        post: Some(post),
    }
}

#[cfg(test)]
mod tests {
    use super::{answer, oembed, post};
    use lava89_protocol::youtube::YouTubeVideo;
    use url::Url;

    fn video(url: &str) -> YouTubeVideo {
        YouTubeVideo::from_url(&Url::parse(url).unwrap_or_else(|_| unreachable!()))
            .unwrap_or_else(|| unreachable!())
    }

    #[test]
    fn oembed_answers_become_a_video_post() {
        let v = video("https://youtu.be/dQw4w9WgXcQ?t=43");
        assert_eq!(
            oembed(&v).unwrap_or_else(|| unreachable!()).as_str(),
            "https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ"
        );
        let body = br#"{"title":"Never Gonna\u0007 Give You Up","author_name":"Rick Astley",
            "author_url":"https://www.youtube.com/@RickAstleyYT","type":"video",
            "thumbnail_url":"https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
            "html":"<iframe src=\"https://www.youtube.com/embed/dQw4w9WgXcQ\"></iframe>"}"#;
        let preview = answer(post(&v, body).unwrap_or_else(|| unreachable!()));
        let json = serde_json::to_value(&preview).unwrap_or_else(|_| unreachable!());
        assert_eq!(json["kind"], "post");
        assert_eq!(json["post"]["provider"], "youtube");
        assert_eq!(json["post"]["state"], "ready");
        assert_eq!(
            json["post"]["url"],
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=43s"
        );
        let content = &json["post"]["content"];
        assert_eq!(content["text"][0]["text"], "Never Gonna Give You Up");
        assert_eq!(content["author"]["name"], "Rick Astley");
        assert_eq!(content["media"][0]["kind"], "video");
        assert_eq!(content["media"][0]["width"], 480);
        assert_eq!(content["media"][0]["height"], 270);
        assert!(!json.to_string().contains("iframe"), "no embed markup");
    }

    #[test]
    fn foreign_links_in_the_answer_are_dropped_and_a_missing_title_is_unavailable() {
        let v = video("https://www.youtube.com/shorts/aqz-KE-bpKQ");
        let body = br#"{"title":"Short","author_url":"javascript:alert(1)",
            "thumbnail_url":"https://evil.example/x.jpg"}"#;
        let p = serde_json::to_value(post(&v, body).unwrap_or_else(|| unreachable!()))
            .unwrap_or_else(|_| unreachable!());
        assert!(p["content"].get("author").is_none());
        assert_eq!(
            p["content"]["media"][0]["url"],
            "https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg"
        );
        assert_eq!(p["content"]["media"][0]["height"], 480);
        assert!(post(&v, br#"{"title":"  "}"#).is_none());
        assert!(post(&v, b"Bad Request").is_none());
        let gone = answer(v.state(lava89_protocol::external_post::State::Unavailable));
        let gone = serde_json::to_value(gone).unwrap_or_else(|_| unreachable!());
        assert_eq!(
            (gone["kind"].as_str(), gone["post"]["state"].as_str()),
            (Some("link"), Some("unavailable"))
        );
    }
}
