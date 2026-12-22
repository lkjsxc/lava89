//! niconico and Vimeo videos. niconico has no oEmbed, but its 50 KB watch page carries a schema.org VideoObject;
//! Vimeo answers its official oEmbed. No embed markup is passed on.
use super::{
    Preview,
    fetch::{Body, MAX, Network},
    metadata,
    youtube::{on, text},
};
use lava89_protocol::{
    external_post::{
        Author, Content, ExternalPost, Media, MediaKind, Post, Provider, RESPONSE_LIMIT, State,
        Text,
    },
    site_links::SiteLink,
};
use scraper::{Html, Selector};
use serde_json::Value;
use url::Url;

const NICO: [&str; 2] = ["www.nicovideo.jp", "ch.nicovideo.jp"];
const NICO_STILLS: [&str; 3] = [
    "img.cdn.nimg.jp",
    "goptim.video.nimg.jp",
    "nicovideo.cdn.nimg.jp",
];

pub(super) async fn lookup(network: &Network, link: &SiteLink) -> Option<State> {
    let mut redirects = 0;
    match link {
        SiteLink::Niconico { id, .. } => {
            let page = Url::parse(&format!("https://www.nicovideo.jp/watch/{id}")).ok()?;
            let mut budget = MAX;
            let (_, mime, bytes) = network
                .get(page, &mut budget, &mut redirects, Body::Page)
                .await
                .ok()?;
            niconico(link, &metadata::decode(&bytes, &mime))
        }
        SiteLink::Vimeo { .. } => {
            let endpoint = Url::parse_with_params(
                "https://vimeo.com/api/oembed.json",
                [("url", link.canonical()), ("width", "1280".into())],
            )
            .ok()?;
            let mut budget = RESPONSE_LIMIT;
            let (_, _, bytes) = network
                .get(endpoint, &mut budget, &mut redirects, Body::Provider)
                .await
                .ok()?;
            vimeo(link, &bytes)
        }
        SiteLink::Bluesky { .. } => None,
    }
}

struct Video {
    title: String,
    name: Option<String>,
    channel: Option<String>,
    poster: Option<String>,
    size: (u32, u32),
}

fn ready(link: &SiteLink, v: Video) -> State {
    State::Ready(Post {
        content: Content {
            url: link.canonical(),
            author: (v.name.is_some() || v.channel.is_some()).then_some(Author {
                name: v.name,
                handle: None,
                url: v.channel,
                avatar_url: None,
            }),
            media: v
                .poster
                .map(|url| Media {
                    kind: MediaKind::Video,
                    url,
                    width: Some(v.size.0),
                    height: Some(v.size.1),
                    alt: Some(v.title.clone()),
                })
                .into_iter()
                .collect(),
            text: vec![Text::Text { text: v.title }],
            created_at: None,
        },
        quote: None,
        reply_to_url: None,
    })
}

pub fn niconico(link: &SiteLink, html: &str) -> Option<State> {
    let doc = Html::parse_document(html);
    let scripts = Selector::parse(r#"script[type="application/ld+json"]"#).ok()?;
    let v = doc.select(&scripts).find_map(|e| {
        let v: Value = serde_json::from_str(&e.text().collect::<String>()).ok()?;
        (v["@type"] == "VideoObject").then_some(v)
    })?;
    let poster = v["thumbnailUrl"]
        .as_array()
        .and_then(|all| all.iter().find_map(|u| on(u, &NICO_STILLS)));
    Some(ready(
        link,
        Video {
            title: text(&v["name"], 300)?,
            name: text(&v["author"]["name"], 120),
            channel: on(&v["author"]["url"], &NICO),
            poster,
            size: (1280, 720),
        },
    ))
}

pub fn vimeo(link: &SiteLink, bytes: &[u8]) -> Option<State> {
    let v: Value = serde_json::from_slice(bytes).ok()?;
    let side = |k: &str| {
        v[k].as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .filter(|n| (1..=16_384).contains(n))
    };
    Some(ready(
        link,
        Video {
            title: text(&v["title"], 300)?,
            name: text(&v["author_name"], 120),
            channel: on(&v["author_url"], &["vimeo.com"]),
            poster: on(&v["thumbnail_url"], &["i.vimeocdn.com"]),
            size: side("width").zip(side("height")).unwrap_or((1280, 720)),
        },
    ))
}

/// The page-shaped fields every client reads, around the provider state.
pub fn answer(post: ExternalPost) -> Preview {
    let content = match &post.state {
        State::Ready(p) | State::Partial(p) => Some(&p.content),
        _ => None,
    };
    let words = content.map(|c| c.text.iter().flat_map(|t| t.label().chars()).take(1000));
    let words: String = words.into_iter().flatten().collect();
    let name = content
        .and_then(|c| c.author.as_ref())
        .and_then(|a| a.name.clone().or_else(|| a.handle.clone()))
        .unwrap_or_default();
    let bluesky = matches!(post.provider, Provider::Bluesky);
    let (title, description) = if bluesky {
        (name, words)
    } else {
        (words, name)
    };
    Preview {
        url: post.url.clone(),
        site_name: match post.provider {
            Provider::Niconico => "ニコニコ動画",
            Provider::Vimeo => "Vimeo",
            _ => "Bluesky",
        }
        .into(),
        title,
        description,
        image_url: content.and_then(|c| c.media.first()).map(|m| m.url.clone()),
        kind: if content.is_some() { "post" } else { "link" }.into(),
        post: Some(post),
    }
}

#[cfg(test)]
mod tests {
    use super::{answer, niconico, vimeo};
    use lava89_protocol::site_links::SiteLink;
    use url::Url;

    fn link(url: &str) -> SiteLink {
        SiteLink::from_url(&Url::parse(url).unwrap_or_else(|_| unreachable!()))
            .unwrap_or_else(|| unreachable!())
    }

    #[test]
    fn a_niconico_page_becomes_a_video_card() {
        let l = link("https://nico.ms/sm9?from=12");
        let html = r#"<script type="application/ld+json">{"@type":"WebSite","name":"niconico"}</script>
            <script type="application/ld+json">{"@type":"VideoObject","name":"レッツゴー！陰陽師",
            "thumbnailUrl":["https://evil.example/a.jpg","https://img.cdn.nimg.jp/s/a/r1280x720l.webp?key=1"],
            "author":{"name":"中の","url":"https://www.nicovideo.jp/user/4"},
            "embedUrl":"https://embed.nicovideo.jp/watch/sm9"}</script>"#;
        let post = l.state(niconico(&l, html).unwrap_or_else(|| unreachable!()));
        let json = serde_json::to_value(answer(post)).unwrap_or_default();
        assert_eq!(json["title"], "レッツゴー！陰陽師");
        assert_eq!(json["post"]["provider"], "niconico");
        assert_eq!(
            json["post"]["url"],
            "https://www.nicovideo.jp/watch/sm9?from=12"
        );
        let content = &json["post"]["content"];
        assert_eq!(content["author"]["name"], "中の");
        assert_eq!(content["media"][0]["kind"], "video");
        assert_eq!(
            content["media"][0]["url"],
            "https://img.cdn.nimg.jp/s/a/r1280x720l.webp?key=1"
        );
        assert!(!json.to_string().contains("embed."));
        assert!(niconico(&l, "<title>ニコニコ</title>").is_none());
    }

    #[test]
    fn a_vimeo_answer_keeps_its_shape_and_drops_foreign_links() {
        let l = link("https://vimeo.com/76979871");
        let body = br#"{"title":"The New Vimeo Player","author_name":"Vimeo","author_url":"javascript:x",
            "width":270,"height":480,"thumbnail_url":"https://i.vimeocdn.com/video/1_295x166","html":"<iframe>"}"#;
        let post = l.state(vimeo(&l, body).unwrap_or_else(|| unreachable!()));
        let json = serde_json::to_value(answer(post)).unwrap_or_default();
        let content = &json["post"]["content"];
        assert_eq!(content["media"][0]["height"], 480);
        assert!(content["author"].get("url").is_none());
        assert!(!json.to_string().contains("iframe"));
        assert!(vimeo(&l, br#"{"title":""}"#).is_none());
    }
}
