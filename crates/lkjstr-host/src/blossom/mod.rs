//! Same-origin Blossom subset. HTML is inert over HTTP and executable only
//! inside the existing verified napplet runner.
mod auth;
mod catalog;
mod store;
#[cfg(test)]
mod tests;
mod upload;

use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use sha2::{Digest, Sha256};
use std::{
    io,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use store::Store;
use tokio::sync::Semaphore;

const MAX_BYTES: usize = 2 * 1024 * 1024;
const MIME: &str = "text/html";
const INERT_CSP: &str =
    "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

#[derive(Clone, Copy, Debug)]
pub struct Failure(StatusCode, &'static str);
impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        (self.0, [("X-Reason", self.1)], self.1).into_response()
    }
}
type ResultResponse = Result<Response, Failure>;
const BAD: Failure = Failure(StatusCode::BAD_REQUEST, "Malformed upload metadata");
const TOO_BIG: Failure = Failure(StatusCode::PAYLOAD_TOO_LARGE, "Maximum blob size is 2 MiB");
const UNAVAILABLE: Failure = Failure(StatusCode::SERVICE_UNAVAILABLE, "Blob service unavailable");

#[derive(Clone)]
struct App {
    store: Arc<Mutex<Store>>,
    slots: Arc<Semaphore>,
    allowed: Vec<&'static str>,
}
pub fn app(root: PathBuf) -> io::Result<Router> {
    with_allowlist(root, vec![auth::OWNER, auth::PUBLISHER])
}
fn with_allowlist(root: PathBuf, allowed: Vec<&'static str>) -> io::Result<Router> {
    Ok(Router::new().fallback(dispatch).with_state(App {
        store: Arc::new(Mutex::new(Store::open(root)?)),
        slots: Arc::new(Semaphore::new(8)),
        allowed,
    }))
}

fn hash_valid(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn blob_path(path: &str) -> Option<&str> {
    let path = path.strip_prefix('/')?;
    let (hash, suffix) = path.split_once('.').unwrap_or((path, ""));
    (hash_valid(hash)
        && (suffix.is_empty() && path == hash
            || !suffix.is_empty()
                && suffix.len() <= 16
                && suffix.bytes().all(|b| b.is_ascii_alphanumeric())))
    .then_some(hash)
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |t| t.as_secs())
}
fn size_header(headers: &HeaderMap, key: &str) -> Result<u64, Failure> {
    let raw = auth::one(headers, key).ok_or(Failure(
        StatusCode::LENGTH_REQUIRED,
        "Upload length required",
    ))?;
    let size: u64 = raw.parse().map_err(|_| BAD)?;
    if size == 0 {
        return Err(BAD);
    }
    if size > MAX_BYTES as u64 {
        return Err(TOO_BIG);
    }
    Ok(size)
}
fn mime_header(headers: &HeaderMap, key: &str) -> Result<(), Failure> {
    let valid = auth::one(headers, key).is_some_and(|v| {
        let v = v.trim();
        v.eq_ignore_ascii_case(MIME) || v.eq_ignore_ascii_case("text/html; charset=utf-8")
    });
    if valid {
        Ok(())
    } else {
        Err(Failure(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Only UTF-8 text/html is accepted",
        ))
    }
}
async fn dispatch(State(app): State<App>, request: Request) -> Response {
    let method = request.method().clone();
    let mut response = if let Ok(_slot) = app.slots.try_acquire() {
        match tokio::time::timeout(Duration::from_secs(15), handle(&app, request)).await {
            Ok(Ok(response)) => response,
            Ok(Err(error)) => error.into_response(),
            Err(_) => UNAVAILABLE.into_response(),
        }
    } else {
        Failure(StatusCode::TOO_MANY_REQUESTS, "Blob service busy").into_response()
    };
    let headers = response.headers_mut();
    for (key, value) in [
        ("access-control-allow-origin", "*"),
        ("access-control-allow-methods", "GET, HEAD, PUT, OPTIONS"),
        (
            "access-control-allow-headers",
            "Authorization, Content-Type, X-SHA-256, X-Content-Length, X-Content-Type",
        ),
        (
            "access-control-expose-headers",
            "X-Reason, Content-Length, Content-Type",
        ),
        ("content-security-policy", INERT_CSP),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        ("strict-transport-security", "max-age=31536000"),
    ] {
        if !headers.contains_key(key) {
            headers.insert(key, HeaderValue::from_static(value));
        }
    }
    if !headers.contains_key(header::CACHE_CONTROL) {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    if method == Method::HEAD {
        *response.body_mut() = Body::empty();
    }
    response
}
async fn handle(app: &App, request: Request) -> ResultResponse {
    let (parts, body) = request.into_parts();
    let path = parts.uri.path();
    if path == "/" && (parts.method == Method::GET || parts.method == Method::HEAD) {
        let store = app.store.clone();
        return tokio::task::spawn_blocking(move || {
            let store = store.lock().map_err(|_| UNAVAILABLE)?;
            catalog::page(&store)
        })
        .await
        .map_err(|_| UNAVAILABLE)?;
    }
    let upload = path == "/upload";
    let hash = blob_path(path);
    if !upload && hash.is_none() {
        return Ok(StatusCode::NOT_FOUND.into_response());
    }
    if parts.method == Method::OPTIONS {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    if upload {
        return upload::handle(app, parts, body).await;
    }
    if parts.method != Method::GET && parts.method != Method::HEAD {
        return Ok((
            StatusCode::METHOD_NOT_ALLOWED,
            [(header::ALLOW, "GET, HEAD, OPTIONS")],
        )
            .into_response());
    }
    let hash = hash.ok_or(BAD)?;
    let path = app.store.lock().map_err(|_| UNAVAILABLE)?.path(hash);
    let is_head = parts.method == Method::HEAD;
    tokio::task::spawn_blocking(move || {
        let metadata = match std::fs::metadata(&path) {
            Ok(meta) => meta,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Ok(StatusCode::NOT_FOUND.into_response());
            }
            Err(_) => return Err(UNAVAILABLE),
        };
        if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_BYTES as u64 {
            return Err(UNAVAILABLE);
        }
        let data = if is_head {
            Body::empty()
        } else {
            Body::from(std::fs::read(path).map_err(|_| UNAVAILABLE)?)
        };
        Ok((
            [
                (header::CONTENT_TYPE, MIME.to_owned()),
                (header::CONTENT_LENGTH, metadata.len().to_string()),
                (
                    header::CACHE_CONTROL,
                    "public, max-age=31536000, immutable".to_owned(),
                ),
            ],
            data,
        )
            .into_response())
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}
