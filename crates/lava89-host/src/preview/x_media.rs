//! Relay only public still-image paths on X's CDN. No arbitrary proxy destinations.
use super::{Service, allow, fetch::DEADLINE, security, x_post::clean};
use axum::{
    extract::{ConnectInfo, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use lava89_protocol::external_post::{Media, MediaKind};
use serde::Deserialize;
use serde_json::Value;
use std::{net::SocketAddr, sync::Arc};
use url::Url;

pub const CDN: &str = "pbs.twimg.com";
pub const MAX_IMAGE: usize = 2 * 1024 * 1024;

#[derive(Deserialize)]
pub(super) struct Args {
    path: String,
}

pub(super) async fn serve(
    State(s): State<Arc<Service>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(args): Query<Args>,
) -> Response {
    let Some(url) = target(&args.path) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    if !allow(&s.media_rate, super::client(peer, &headers), 120) {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }
    // Keep the queue and its wait bounded while letting a viewport's stills load together.
    let Ok(_request) = s.media_requests.try_acquire() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let image = tokio::time::timeout(DEADLINE, async {
        let _slot = s.media_slots.acquire().await.map_err(|_| ())?;
        s.network.image(url).await
    })
    .await;
    match image {
        Ok(Ok((mime, bytes))) if raster(&mime, &bytes) => (
            [
                (header::CONTENT_TYPE, mime),
                (header::CONTENT_SECURITY_POLICY, "default-src 'none'".into()),
            ],
            bytes,
        )
            .into_response(),
        _ => StatusCode::BAD_GATEWAY.into_response(),
    }
}

pub fn target(path: &str) -> Option<Url> {
    let parts: Vec<_> = path.strip_prefix('/')?.split('/').collect();
    let id = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
    let file = |part: &str| {
        let Some((stem, ext)) = part.rsplit_once('.') else {
            return false;
        };
        !stem.is_empty()
            && stem
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            && matches!(ext, "jpg" | "jpeg" | "png" | "webp" | "gif")
    };
    if path.len() > 200
        || !match parts.as_slice() {
            ["media" | "tweet_video_thumb", name] | ["sticky", "default_profile_images", name] => {
                file(name)
            }
            ["profile_images" | "tweet_video_thumb", owner, name] => id(owner) && file(name),
            [
                "amplify_video_thumb" | "ext_tw_video_thumb",
                owner,
                "img",
                name,
            ] => id(owner) && file(name),
            _ => false,
        }
    {
        return None;
    }
    let mut url = Url::parse(&format!("https://{CDN}{path}")).ok()?;
    if let ["media", ..] = parts.as_slice() {
        url.query_pairs_mut().append_pair("name", "small");
    }
    Some(url)
}

pub fn local(raw: &str) -> Option<String> {
    let url = security::target(raw).ok()?;
    if url.host_str() != Some(CDN) || url.scheme() != "https" || url.port().is_some() {
        return None;
    }
    let path = if url.path().rsplit('/').next()?.contains('.') {
        url.path().to_owned()
    } else {
        let format = url.query_pairs().find(|(key, _)| key == "format")?.1;
        format!("{}.{format}", url.path())
    };
    target(&path)?;
    Some(format!(
        "/preview/media?{}",
        url::form_urlencoded::Serializer::new(String::new())
            .append_pair("path", &path)
            .finish()
    ))
}

pub fn raster(mime: &str, bytes: &[u8]) -> bool {
    match mime {
        "image/jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        "image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        _ => false,
    }
}

fn still(value: &Value) -> Option<Media> {
    if value["ext_media_availability"]["status"]
        .as_str()
        .is_some_and(|v| v != "Available")
    {
        return None;
    }
    let kind = match value["type"].as_str()? {
        "photo" => MediaKind::Image,
        "video" | "animated_gif" => MediaKind::Video,
        _ => return None,
    };
    let dimension = |axis| {
        value["original_info"][axis]
            .as_u64()
            .filter(|n| (1..=32768).contains(n))
            .and_then(|n| u32::try_from(n).ok())
    };
    let dimensions = dimension("width").zip(dimension("height"));
    Some(Media {
        kind,
        url: local(value["media_url_https"].as_str()?)?,
        width: dimensions.map(|size| size.0),
        height: dimensions.map(|size| size.1),
        alt: clean(&value["ext_alt_text"], 200),
    })
}

pub fn stills(post: &Value) -> (Vec<Media>, bool) {
    if let Some(entries) = post["mediaDetails"].as_array().filter(|v| !v.is_empty()) {
        let stills: Vec<_> = entries.iter().take(4).filter_map(still).collect();
        let incomplete =
            stills.len() != entries.len() || stills.iter().any(|image| image.width.is_none());
        return (stills, incomplete);
    }
    let photos = post["photos"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let mut stills: Vec<_> = photos
        .iter()
        .take(4)
        .filter_map(|photo| {
            let dimension = |axis| {
                photo[axis]
                    .as_u64()
                    .filter(|n| (1..=32768).contains(n))
                    .and_then(|n| u32::try_from(n).ok())
            };
            let dimensions = dimension("width").zip(dimension("height"));
            Some(Media {
                kind: MediaKind::Image,
                url: local(photo["url"].as_str()?)?,
                width: dimensions.map(|size| size.0),
                height: dimensions.map(|size| size.1),
                alt: None,
            })
        })
        .collect();
    let video = &post["video"];
    let mut incomplete =
        stills.len() != photos.len() || stills.iter().any(|image| image.width.is_none());
    if !video.is_null() {
        incomplete = true;
        if stills.len() < 4
            && video["mediaAvailability"]["status"] == "available"
            && let Some(url) = video["poster"].as_str().and_then(local)
        {
            stills.push(Media {
                kind: MediaKind::Video,
                url,
                width: None,
                height: None,
                alt: None,
            });
        }
    }
    incomplete |= stills.is_empty()
        && post["entities"]["media"]
            .as_array()
            .is_some_and(|v| !v.is_empty());
    (stills, incomplete)
}
