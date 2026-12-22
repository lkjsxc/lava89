//! Optional same-origin preview service; no account, cookie, key or relay ownership.
mod bluesky;
mod bluesky_text;
mod cache;
mod fetch;
#[cfg(test)]
mod fetch_test;
mod metadata;
mod security;
#[cfg(test)]
mod tests;
mod video_page;
mod x_media;
mod x_oembed;
mod x_post;
mod x_source;
#[cfg(test)]
mod x_tests;
mod x_text;
mod youtube;
use axum::{
    Json, Router,
    extract::{ConnectInfo, Query, State},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use lava89_protocol::{
    external_post::{ExternalPost, XStatus},
    site_links::SiteLink,
    youtube::YouTubeVideo,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    net::{IpAddr, SocketAddr},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tokio::sync::Semaphore;
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub url: String,
    pub site_name: String,
    pub title: String,
    pub description: String,
    pub image_url: Option<String>,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub post: Option<ExternalPost>,
}
impl Preview {
    fn fallback(url: &url::Url) -> Self {
        Self {
            url: url.to_string(),
            site_name: url.host_str().unwrap_or("").into(),
            title: url.path().chars().take(500).collect(),
            description: String::new(),
            image_url: None,
            kind: "link".into(),
            post: None,
        }
    }
}
struct Service {
    origin: String,
    network: fetch::Network,
    cache: Mutex<cache::Cache>,
    rate: Rates,
    media_rate: Rates,
    slots: Semaphore,
    media_requests: Semaphore,
    media_slots: Semaphore,
}
// Each lane holds at most 4096 clients in the current minute.
type Rates = Mutex<BTreeMap<IpAddr, (u64, u32)>>;
pub fn app(cache_dir: PathBuf, origin: String) -> std::io::Result<Router> {
    app_with_network(cache_dir, origin, fetch::Network::default())
}
fn app_with_network(
    cache_dir: PathBuf,
    origin: String,
    network: fetch::Network,
) -> std::io::Result<Router> {
    let state = Arc::new(Service {
        origin,
        network,
        cache: Mutex::new(cache::Cache::open(cache_dir)?),
        rate: Mutex::new(BTreeMap::new()),
        media_rate: Mutex::new(BTreeMap::new()),
        slots: Semaphore::new(8),
        media_requests: Semaphore::new(20),
        media_slots: Semaphore::new(4),
    });
    Ok(Router::new()
        .route(
            "/preview/health",
            get(|| async { Json(serde_json::json!({"ok":true,"version":1})) }),
        )
        .route("/preview", get(preview))
        .route("/preview/media", get(x_media::serve))
        .with_state(state.clone())
        .layer(middleware::from_fn_with_state(state, headers)))
}
async fn headers(
    State(s): State<Arc<Service>>,
    request: axum::extract::Request,
    next: Next,
) -> Response {
    let origin = request.headers().get(header::ORIGIN).cloned();
    let mut response = if origin
        .as_ref()
        .is_some_and(|o| o.as_bytes() != s.origin.as_bytes())
    {
        StatusCode::FORBIDDEN.into_response()
    } else {
        next.run(request).await
    };
    let h = response.headers_mut();
    h.insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    h.insert(
        header::REFERRER_POLICY,
        header::HeaderValue::from_static("no-referrer"),
    );
    h.insert(header::VARY, header::HeaderValue::from_static("Origin"));
    if let Some(o) = origin.filter(|o| o.as_bytes() == s.origin.as_bytes()) {
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, o);
    }
    response
}
#[derive(Deserialize)]
struct Args {
    url: String,
}
async fn preview(
    State(s): State<Arc<Service>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(args): Query<Args>,
) -> Response {
    if !allow(&s.rate, client(peer, &headers), 30) {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }
    let Ok(url) = security::target(&args.url) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let key = XStatus::from_url(&url)
        .map(|s| format!("x-embed-v2:{}", s.id))
        .or_else(|| YouTubeVideo::from_url(&url).map(|v| format!("youtube-v1:{}", v.canonical())))
        .or_else(|| SiteLink::from_url(&url).map(|l| format!("site-v1:{}", l.canonical())));
    let key = key.as_deref().unwrap_or(url.as_str());
    if let Some(e) = s.cache.lock().ok().and_then(|mut c| c.get(key)) {
        return Json(e.preview).into_response();
    }
    let Ok(_slot) = s.slots.try_acquire() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let result = s.network.preview(&url).await;
    let ok = result.is_ok();
    let answer = result.unwrap_or_else(|_| Preview::fallback(&url));
    if let Ok(mut c) = s.cache.lock() {
        c.put(key, answer.clone(), ok);
    }
    Json(answer).into_response()
}
fn client(peer: SocketAddr, headers: &HeaderMap) -> IpAddr {
    // Only the loopback edge may supply an address, with an overwritten X-Real-IP.
    if peer.ip().is_loopback() {
        headers
            .get("x-real-ip")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .unwrap_or(peer.ip())
    } else {
        peer.ip()
    }
}

fn allow(rates: &Rates, ip: IpAddr, limit: u32) -> bool {
    let Ok(mut rates) = rates.lock() else {
        return false;
    };
    let now = cache::now() / 60;
    rates.retain(|_, (at, _)| *at == now);
    if rates.len() >= 4096 && !rates.contains_key(&ip) {
        return false;
    }
    let entry = rates.entry(ip).or_insert((now, 0));
    entry.1 = entry.1.saturating_add(1);
    entry.1 <= limit
}
