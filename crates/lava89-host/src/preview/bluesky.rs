//! One public Bluesky post through the network's open, unauthenticated AppView (no key, no cookie).
use super::{
    bluesky_text::{shared_page, text},
    fetch::{Body, MAX, Network},
    security,
    x_text::clean,
    youtube::on,
};
use lava89_protocol::external_post::{Author, Content, Media, MediaKind, Post, State};
use serde_json::Value;
use url::Url;

pub const API: &str = "public.api.bsky.app";
const CDN: [&str; 2] = ["cdn.bsky.app", "video.bsky.app"];

pub(super) async fn lookup(network: &Network, account: &str, key: &str) -> Option<State> {
    let uri = format!("at://{account}/app.bsky.feed.post/{key}");
    let endpoint = Url::parse_with_params(
        &format!("https://{API}/xrpc/app.bsky.feed.getPostThread"),
        [("uri", uri.as_str()), ("depth", "0"), ("parentHeight", "0")],
    )
    .ok()?;
    let (mut budget, mut redirects) = (MAX, 0);
    let (_, _, bytes) = network
        .get(endpoint, &mut budget, &mut redirects, Body::Provider)
        .await
        .ok()?;
    post(&bytes)
}

pub fn post(bytes: &[u8]) -> Option<State> {
    let v: Value = serde_json::from_slice(bytes).ok()?;
    let v = &v["thread"]["post"];
    // An account that asks to be shown only to people signed in to Bluesky is not shown here.
    if hidden(v) {
        return Some(State::Restricted);
    }
    let embed = &v["embed"];
    let content = content(v, &v["record"], embed)?;
    let quoted = match embed["$type"].as_str() {
        Some("app.bsky.embed.record#view") => &embed["record"],
        Some("app.bsky.embed.recordWithMedia#view") => &embed["record"]["record"],
        _ => &Value::Null,
    };
    let quote = (quoted["$type"] == "app.bsky.embed.record#viewRecord" && !hidden(quoted))
        .then(|| self::content(quoted, &quoted["value"], &quoted["embeds"][0]))
        .flatten();
    let reply_to_url = v["record"]["reply"]["parent"]["uri"]
        .as_str()
        .and_then(|uri| page(uri, None));
    Some(State::Ready(Post {
        content,
        quote,
        reply_to_url,
    }))
}

fn labelled(v: &Value, names: &[&str]) -> bool {
    v.as_array().is_some_and(|all| {
        all.iter()
            .any(|l| l["neg"] != true && l["val"].as_str().is_some_and(|s| names.contains(&s)))
    })
}

fn hidden(v: &Value) -> bool {
    labelled(&v["author"]["labels"], &["!no-unauthenticated", "!hide"])
        || labelled(&v["labels"], &["!hide", "!takedown"])
}

/// The public page of an `at://` post address.
fn page(uri: &str, handle: Option<&str>) -> Option<String> {
    let (did, key) = uri
        .strip_prefix("at://")?
        .split_once("/app.bsky.feed.post/")?;
    let url = format!(
        "https://bsky.app/profile/{}/post/{key}",
        handle.unwrap_or(did)
    );
    Some(security::target(&url).ok()?.into())
}

fn content(v: &Value, record: &Value, embed: &Value) -> Option<Content> {
    let author = &v["author"];
    let handle = author["handle"]
        .as_str()
        .filter(|h| *h != "handle.invalid" && h.len() <= 253)
        .map(|h| clean(h, 253));
    let url = page(v["uri"].as_str()?, handle.as_deref())?;
    let name = author["displayName"]
        .as_str()
        .map(|s| clean(s, 120).trim().to_owned())
        .filter(|s| !s.is_empty());
    let mut text = text(record);
    text.extend(shared_page(embed, &text));
    // Pictures their author or Bluesky marked as adult or graphic stay behind the link.
    let media = if labelled(
        &v["labels"],
        &["porn", "sexual", "nudity", "graphic-media", "gore"],
    ) {
        Vec::new()
    } else {
        media(embed)
    };
    if text.is_empty() && media.is_empty() && embed.is_null() {
        return None;
    }
    Some(Content {
        author: Some(Author {
            url: handle
                .as_deref()
                .map(|h| format!("https://bsky.app/profile/{h}")),
            name,
            handle,
            avatar_url: on(&author["avatar"], &CDN),
        }),
        url,
        text,
        media,
        created_at: record["createdAt"]
            .as_str()
            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
            .and_then(|d| d.timestamp().try_into().ok()),
    })
}

fn media(embed: &Value) -> Vec<Media> {
    let embed = if embed["$type"] == "app.bsky.embed.recordWithMedia#view" {
        &embed["media"]
    } else {
        embed
    };
    let side = |v: &Value, k: &str| {
        v["aspectRatio"][k]
            .as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .filter(|n| *n > 0)
    };
    let still = |v: &Value, key: &str, kind| {
        Some(Media {
            kind,
            url: on(&v[key], &CDN)?,
            width: side(v, "width"),
            height: side(v, "height"),
            alt: v["alt"]
                .as_str()
                .map(|s| clean(s, 500))
                .filter(|s| !s.is_empty()),
        })
    };
    match embed["$type"].as_str() {
        Some("app.bsky.embed.images#view") => embed["images"]
            .as_array()
            .into_iter()
            .flatten()
            .take(4)
            .filter_map(|i| still(i, "thumb", MediaKind::Image))
            .collect(),
        Some("app.bsky.embed.video#view") => still(embed, "thumbnail", MediaKind::Video)
            .into_iter()
            .collect(),
        Some("app.bsky.embed.external#view") => {
            still(&embed["external"], "thumb", MediaKind::Image)
                .into_iter()
                .collect()
        }
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::post;
    use serde_json::{Value, json};

    fn view(text: &str, more: Value) -> Value {
        let mut v = json!({"uri":"at://did:plc:aaa/app.bsky.feed.post/3kk",
            "author":{"handle":"mina.example","displayName":"Mina","avatar":"https://cdn.bsky.app/img/avatar/a"},
            "record":{"text":text,"createdAt":"2026-12-03T00:00:00Z"}});
        for (k, x) in more.as_object().into_iter().flatten() {
            v[k] = x.clone();
        }
        v
    }
    fn read(v: Value) -> Value {
        let body = json!({"thread":{"post":v}}).to_string();
        post(body.as_bytes())
            .and_then(|s| serde_json::to_value(s).ok())
            .unwrap_or_default()
    }

    #[test]
    fn words_links_pictures_and_a_quote_are_read() {
        // "朝 " is four bytes, so the link starts at byte 4.
        let mut v = view(
            "朝 example.com #海",
            json!({"embed":{"$type":"app.bsky.embed.recordWithMedia#view",
            "media":{"$type":"app.bsky.embed.images#view","images":[
                {"thumb":"https://cdn.bsky.app/img/a","alt":"Sea","aspectRatio":{"width":4,"height":3}},
                {"thumb":"https://evil.example/b"}]},
            "record":{"record":{"$type":"app.bsky.embed.record#viewRecord",
                "uri":"at://did:plc:bbb/app.bsky.feed.post/3qq","author":{"handle":"sora.example"},
                "value":{"text":"Quoted"},"embeds":[]}}}}),
        );
        v["record"]["facets"] = json!([
            {"index":{"byteStart":16,"byteEnd":20},"features":[{"$type":"app.bsky.richtext.facet#tag","tag":"海"}]},
            {"index":{"byteStart":4,"byteEnd":15},"features":[{"$type":"app.bsky.richtext.facet#link","uri":"https://example.com/a"}]},
            {"index":{"byteStart":1,"byteEnd":2},"features":[{"$type":"app.bsky.richtext.facet#tag","tag":"x"}]}]);
        let s = read(v);
        assert_eq!(s["state"], "ready");
        let c = &s["content"];
        assert_eq!(c["url"], "https://bsky.app/profile/mina.example/post/3kk");
        assert_eq!(c["author"]["name"], "Mina");
        assert_eq!(
            c["text"],
            json!([{"kind":"text","text":"朝 "},
                {"kind":"link","text":"example.com","url":"https://example.com/a"},
                {"kind":"text","text":" "},
                {"kind":"hashtag","text":"#海","url":"https://bsky.app/hashtag/%E6%B5%B7"}])
        );
        assert_eq!(c["media"].as_array().map(Vec::len), Some(1));
        assert_eq!(c["media"][0]["width"], 4);
        assert_eq!(s["quote"]["text"][0]["text"], "Quoted");
    }

    #[test]
    fn labels_are_honoured() {
        let private = view(
            "Hi",
            json!({"author":{"handle":"a.example","labels":[{"val":"!no-unauthenticated"}]}}),
        );
        assert_eq!(read(private)["state"], "restricted");
        let adult = view(
            "Hi",
            json!({"labels":[{"val":"porn"}],"embed":{"$type":"app.bsky.embed.images#view",
            "images":[{"thumb":"https://cdn.bsky.app/img/a"}]}}),
        );
        assert_eq!(read(adult)["content"]["media"], json!([]));
        assert!(post(br#"{"error":"NotFound"}"#).is_none());
    }
}
