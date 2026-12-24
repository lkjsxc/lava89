use super::*;
use axum::{
    body::{Body, to_bytes},
    http::Request,
};
use lava89_protocol::external_post::RESPONSE_LIMIT;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicUsize, Ordering};
use tower::ServiceExt;

const PHOTOS: &str = "1719268738745446576";
const VIDEO: &str = "1969515038512926823";
const QUOTE: &str = "1560621791470448642";
const REPLY: &str = "1095659600420966400";
const MISSING: &str = "83659275024601088";

#[derive(Deserialize)]
struct Id {
    id: String,
    token: String,
}

async fn upstream(Query(query): Query<Id>, headers: HeaderMap) -> Response {
    assert!(!headers.contains_key(header::COOKIE));
    assert!(!headers.contains_key(header::REFERER));
    let body = match query.id.as_str() {
        "20" if query.token == "6dq1a2xwd93" => include_str!("fixtures/x-text.json"),
        PHOTOS if query.token == "4618pokw7us" => include_str!("fixtures/x-photos.json"),
        VIDEO => include_str!("fixtures/x-video.json"),
        QUOTE => include_str!("fixtures/x-quote.json"),
        REPLY => include_str!("fixtures/x-reply.json"),
        MISSING => include_str!("fixtures/x-missing.json"),
        "32" => {
            r#"{"__typename":"TweetTombstone","tombstone":{"text":{"text":"This post is from a protected account"}}}"#
        }
        "33" => {
            return (
                [(header::CONTENT_TYPE, "application/json")],
                "x".repeat(fetch::MAX + 1),
            )
                .into_response();
        }
        "34" => {
            tokio::time::sleep(std::time::Duration::from_secs(7)).await;
            return StatusCode::REQUEST_TIMEOUT.into_response();
        }
        "36" => {
            return (
                StatusCode::FOUND,
                [(header::LOCATION, "https://publish.x.com/oembed")],
            )
                .into_response();
        }
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    ([(header::CONTENT_TYPE, "application/json")], body).into_response()
}

async fn fallback(Query(args): Query<Args>) -> Response {
    let Some(id) = args.url.rsplit('/').next() else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    if id == "34" {
        tokio::time::sleep(std::time::Duration::from_secs(7)).await;
        return StatusCode::REQUEST_TIMEOUT.into_response();
    }
    Json(json!({
        "url":args.url, "author_name":"Reader",
        "html":"<blockquote><p>Fallback<br>&amp; safe<script>ignored()</script><a href='javascript:bad()'> link</a></p></blockquote>",
        "thumbnail_url":"https://127.0.0.1/media/a.png",
    })).into_response()
}

async fn request(app: &Router, path: &str) -> Response {
    let mut request = Request::builder()
        .uri(path)
        .body(Body::empty())
        .unwrap_or_else(|_| unreachable!());
    request
        .extensions_mut()
        .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 41000))));
    app.clone()
        .oneshot(request)
        .await
        .unwrap_or_else(|_| unreachable!())
}

async fn lookup(app: &Router, source: &str) -> Value {
    let path = format!(
        "/preview?{}",
        url::form_urlencoded::Serializer::new(String::new())
            .append_pair("url", source)
            .finish()
    );
    let response = request(app, &path).await;
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = to_bytes(response.into_body(), RESPONSE_LIMIT)
        .await
        .unwrap_or_else(|_| unreachable!());
    serde_json::from_slice(&bytes).unwrap_or_else(|_| unreachable!())
}

#[tokio::test]
async fn x_preview_routes_replay_fixtures_and_share_cache() {
    let hits = Arc::new(AtomicUsize::new(0));
    let server = Router::new()
        .route(
            "/tweet-result",
            get({
                let hits = hits.clone();
                move |query, headers| {
                    hits.fetch_add(1, Ordering::Relaxed);
                    upstream(query, headers)
                }
            }),
        )
        .route("/oembed", get(fallback))
        .route(
            "/media/{name}",
            get(
                |axum::extract::Path(name): axum::extract::Path<String>| async move {
                    match name.as_str() {
                        "burst.png" => {
                            tokio::time::sleep(std::time::Duration::from_millis(80)).await;
                            (
                                [(header::CONTENT_TYPE, "image/png")],
                                &b"\x89PNG\r\n\x1a\n"[..],
                            )
                                .into_response()
                        }
                        "ok.png" => (
                            [(header::CONTENT_TYPE, "image/png")],
                            &b"\x89PNG\r\n\x1a\n"[..],
                        )
                            .into_response(),
                        "svg.png" => {
                            ([(header::CONTENT_TYPE, "image/svg+xml")], "<svg/>").into_response()
                        }
                        "spoof.png" => {
                            ([(header::CONTENT_TYPE, "image/png")], "<svg/>").into_response()
                        }
                        "huge.png" => (
                            [(header::CONTENT_TYPE, "image/png")],
                            vec![0; x_media::MAX_IMAGE + 1],
                        )
                            .into_response(),
                        _ => (StatusCode::FOUND, [(header::LOCATION, "http://127.0.0.1")])
                            .into_response(),
                    }
                },
            ),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .unwrap_or_else(|_| unreachable!());
    let endpoint = listener.local_addr().ok();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, server).await;
    });
    let dir = tempfile::tempdir().unwrap_or_else(|_| unreachable!());
    let create = || {
        app_with_network(
            dir.path().to_owned(),
            "https://lava89.test".into(),
            fetch::Network::with_endpoint(endpoint),
        )
        .unwrap_or_else(|_| unreachable!())
    };

    let app = create();
    let text = lookup(&app, "https://x.com/jack/status/20?s=20").await;
    let alias = lookup(&create(), "https://twitter.com/jack/status/20").await;
    assert_eq!(text, alias);
    assert_eq!(hits.load(Ordering::Relaxed), 1);
    assert_eq!(text["post"]["state"], "ready");
    assert_eq!(text["post"]["url"], "https://x.com/jack/status/20");
    assert_eq!(text["post"]["content"]["createdAt"], 1142974214);
    for (id, state, field, expected) in [
        (PHOTOS, "ready", "/content/media/1/width", json!(898)),
        (VIDEO, "partial", "/content/media/0/kind", json!("video")),
        (
            QUOTE,
            "ready",
            "/quote/author/handle",
            json!("JoyceWhiteVance"),
        ),
        (
            REPLY,
            "ready",
            "/replyToUrl",
            json!("https://x.com/edent/status/1095653997644574720"),
        ),
    ] {
        let value = lookup(&app, &format!("https://twitter.com/i/web/status/{id}")).await;
        assert_eq!(value["post"]["state"], state, "{value}");
        assert_eq!(value["post"].pointer(field), Some(&expected), "{value}");
        assert!(!value.to_string().contains("pbs.twimg.com"));
    }

    for (id, state) in [
        (MISSING, "unavailable"),
        ("32", "restricted"),
        ("31", "partial"),
        ("33", "partial"),
        ("36", "partial"),
    ] {
        let value = lookup(&app, &format!("https://x.com/reader/status/{id}")).await;
        assert_eq!(value["post"]["state"], state);
        if state == "partial" {
            assert_eq!(value["description"], "Fallback\n& safe link");
            assert_eq!(value["post"]["content"]["media"], json!([]));
            assert!(!value.to_string().contains("javascript"));
        } else {
            assert!(value["post"].get("content").is_none());
        }
    }
    let start = tokio::time::Instant::now();
    let timed = lookup(&app, "https://x.com/reader/status/34").await;
    assert_eq!(timed["post"]["state"], "unavailable");
    assert!(start.elapsed() < std::time::Duration::from_millis(6600));

    for (path, status) in [
        ("media/ok.png", 200),
        ("media/svg.png", 502),
        ("media/spoof.png", 502),
        ("media/huge.png", 502),
        ("media/redirect.png", 502),
        ("%2e%2e/media/ok.png", 400),
    ] {
        let response = request(&app, &format!("/preview/media?path=%2F{path}")).await;
        assert_eq!(response.status().as_u16(), status, "{path}");
        assert_eq!(
            response.headers()[header::X_CONTENT_TYPE_OPTIONS],
            "nosniff"
        );
    }
    let burst = (0..8).map(|_| request(&app, "/preview/media?path=%2Fmedia%2Fburst.png"));
    assert!(
        futures_util::future::join_all(burst)
            .await
            .iter()
            .all(|response| response.status() == StatusCode::OK)
    );
    server.abort();
}
