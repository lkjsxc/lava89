use super::*;
use axum::{body::to_bytes, http::Request};
use lava89_protocol::{
    EventTemplate, finalize_event, nostr_authorization_header, parse_secret_key_hex,
    public_key_from_secret,
};
use tower::ServiceExt;

const HTML: &[u8] = b"<!doctype html><title>Test</title><script>alert(1)</script>";
const TEST_SECRET: &str = "0000000000000000000000000000000000000000000000000000000000000001";
fn signed(hash: &str, expiry: u64, verb: &str, domain: &str) -> String {
    // Publicly known synthetic test key, never part of the production allowlist.
    let secret = parse_secret_key_hex(TEST_SECRET).unwrap_or_else(|| unreachable!());
    let event = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: now().saturating_sub(60),
            kind: 24242,
            tags: vec![
                vec!["t".into(), verb.into()],
                vec!["x".into(), hash.into()],
                vec!["expiration".into(), expiry.to_string()],
                vec!["server".into(), domain.into()],
            ],
            content: String::new(),
        },
        &secret,
    )
    .unwrap_or_else(|_| unreachable!());
    nostr_authorization_header(&event).unwrap_or_else(|_| unreachable!())
}
async fn call(
    app: &Router,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    data: Body,
) -> Response {
    let mut request = Request::builder().method(method).uri(path);
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    app.clone()
        .oneshot(request.body(data).unwrap_or_else(|_| unreachable!()))
        .await
        .unwrap_or_else(|_| unreachable!())
}
#[tokio::test]
async fn upload_and_reopen() -> Result<(), Box<dyn std::error::Error>> {
    let temp = tempfile::tempdir()?;
    let secret = parse_secret_key_hex(TEST_SECRET).ok_or("test key")?;
    let pubkey = public_key_from_secret(&secret).map_err(|_| "test key")?;
    let pubkey: &'static str = Box::leak(pubkey.into_boxed_str());
    let production = app(temp.path().to_owned())?;
    let app = with_allowlist(temp.path().to_owned(), vec![pubkey])?;
    let hash = format!("{:x}", Sha256::digest(HTML));
    let auth = signed(&hash, now() + 600, "upload", auth::DOMAIN);
    let mime = ("content-type", MIME);
    let auth_header = ("authorization", auth.as_str());
    let size = HTML.len().to_string();
    let r = call(
        &app,
        "HEAD",
        "/upload",
        &[
            auth_header,
            ("x-sha-256", &hash),
            ("x-content-length", &size),
            ("x-content-type", MIME),
        ],
        Body::empty(),
    )
    .await;
    assert_eq!(r.status(), StatusCode::OK);
    for (expected, router, body) in [
        (StatusCode::FORBIDDEN, &production, HTML),
        (StatusCode::CONFLICT, &app, b"wrong".as_slice()),
        (StatusCode::CREATED, &app, HTML),
        (StatusCode::OK, &app, HTML),
    ] {
        let r = call(
            router,
            "PUT",
            "/upload",
            &[auth_header, mime],
            Body::from(body),
        )
        .await;
        assert_eq!(r.status(), expected);
        assert_eq!(r.headers()["access-control-allow-origin"], "*");
        if expected.is_success() {
            let json: serde_json::Value =
                serde_json::from_slice(&to_bytes(r.into_body(), 4096).await?)?;
            assert_eq!(json["sha256"], hash);
            assert_eq!(json["type"], MIME);
        }
    }
    for bad in [
        signed(&hash, now() - 1, "upload", auth::DOMAIN),
        signed(&hash, now() + 600, "delete", auth::DOMAIN),
        signed(&hash, now() + 600, "upload", "another.example"),
    ] {
        let r = call(
            &app,
            "PUT",
            "/upload",
            &[("authorization", &bad), mime],
            Body::from(HTML),
        )
        .await;
        assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
    }
    let forged = format!("{}x", auth);
    assert_eq!(
        call(
            &app,
            "PUT",
            "/upload",
            &[("authorization", &forged), mime],
            Body::from(HTML)
        )
        .await
        .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        call(
            &app,
            "PUT",
            "/upload",
            &[auth_header, ("content-type", "application/javascript")],
            Body::from(HTML)
        )
        .await
        .status(),
        StatusCode::UNSUPPORTED_MEDIA_TYPE
    );
    assert_eq!(
        call(
            &app,
            "PUT",
            "/upload",
            &[auth_header, mime],
            Body::from(vec![b'a'; MAX_BYTES + 1])
        )
        .await
        .status(),
        StatusCode::PAYLOAD_TOO_LARGE
    );
    drop(app);
    let reopened = super::app(temp.path().to_owned())?;
    for path in [format!("/{hash}"), format!("/{hash}.html")] {
        let r = call(&reopened, "GET", &path, &[], Body::empty()).await;
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.headers()["content-type"], MIME);
        assert!(
            r.headers()["content-security-policy"]
                .to_str()?
                .starts_with("sandbox;")
        );
        assert_eq!(
            r.headers()["cache-control"],
            "public, max-age=31536000, immutable"
        );
        assert_eq!(to_bytes(r.into_body(), MAX_BYTES).await?.as_ref(), HTML);
        let r = call(&reopened, "HEAD", &path, &[], Body::empty()).await;
        assert_eq!(r.headers()["content-length"].to_str()?, size);
        assert!(to_bytes(r.into_body(), MAX_BYTES).await?.is_empty());
    }
    let r = call(&reopened, "GET", "/", &[], Body::empty()).await;
    assert_eq!(r.status(), StatusCode::OK);
    let page = String::from_utf8(to_bytes(r.into_body(), MAX_BYTES).await?.to_vec())?;
    assert!(page.contains(&hash) && !page.contains("<script>"));
    assert_eq!(
        call(
            &reopened,
            "GET",
            &format!("/{}", "0".repeat(64)),
            &[],
            Body::empty()
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        call(&reopened, "OPTIONS", "/upload", &[], Body::empty())
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    Ok(())
}
