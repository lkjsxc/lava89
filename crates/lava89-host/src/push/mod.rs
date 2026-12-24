//! Same-origin, opt-in Web Push. Browser subscriptions have no account credentials.
mod config;
mod name;
mod policy;
mod relay;
mod store;
mod watcher;
mod webpush;

pub use config::Config;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, OriginalUri, State},
    http::{HeaderMap, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use lava89_protocol::nip98::verify_http_authorization;
use serde::de::DeserializeOwned;
use serde_json::json;
use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use store::{Device, Error, Store, Subscription, Target};
use tokio::sync::{Semaphore, watch};
use webpush::{Keys, Vapid};

struct Service {
    upgrade: watch::Sender<()>,
    config: Config,
    store: Store,
    vapid: Vapid,
    http: reqwest::Client,
    sends: Semaphore,
    relay_slots: Arc<Semaphore>,
}

pub fn app(config: Config) -> Result<Router, Box<dyn std::error::Error>> {
    let store = Store::open(&config.state)?;
    let vapid = Vapid::load(&config.state)?;
    let (upgrade, updates) = watch::channel(());
    let service = Arc::new(Service {
        upgrade,
        config,
        store,
        vapid,
        http: reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()?,
        sends: Semaphore::new(16),
        relay_slots: Arc::new(Semaphore::new(relay::MAX_CONNECTIONS)),
    });
    tokio::spawn(watcher::run(Arc::downgrade(&service), updates));
    Ok(Router::new()
        .route("/push/key", get(key))
        .route("/push/subscribe", post(enroll).delete(remove))
        .route("/push/test", post(test))
        .with_state(service)
        .layer(DefaultBodyLimit::max(8 * 1024))
        .layer(middleware::from_fn(|request, next: Next| async move {
            let mut response = next.run(request).await;
            response.headers_mut().insert(
                header::CACHE_CONTROL,
                header::HeaderValue::from_static("no-store"),
            );
            response
        })))
}

async fn key(State(service): State<Arc<Service>>) -> Json<serde_json::Value> {
    Json(json!({"key": service.vapid.public}))
}

async fn enroll(
    State(service): State<Arc<Service>>,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
    body: Bytes,
) -> Result<StatusCode, Failure> {
    let (owner, payload) = parse::<Subscription>(&service, uri, Method::POST, headers, body)?;
    service
        .store
        .enroll(&owner, payload, now(), service.config.fixture)?;
    service.upgrade.send_replace(());
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(
    State(service): State<Arc<Service>>,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
    body: Bytes,
) -> Result<StatusCode, Failure> {
    let (owner, payload) = parse::<Target>(&service, uri, Method::DELETE, headers, body)?;
    service.store.remove(&owner, &payload.endpoint)?;
    service.upgrade.send_replace(());
    Ok(StatusCode::NO_CONTENT)
}

async fn test(
    State(service): State<Arc<Service>>,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
    body: Bytes,
) -> Result<StatusCode, Failure> {
    let (owner, payload) = parse::<Target>(&service, uri, Method::POST, headers, body)?;
    let permit = service.sends.try_acquire().map_err(|_| Error::Busy)?;
    let (device, lang) = service.store.test(&owner, &payload.endpoint, now())?;
    let sent = service.deliver(&device, &policy::test(lang)).await;
    drop(permit);
    sent?;
    Ok(StatusCode::NO_CONTENT)
}

fn parse<T: DeserializeOwned>(
    service: &Service,
    uri: axum::http::Uri,
    method: Method,
    headers: HeaderMap,
    body: Bytes,
) -> Result<(String, T), Failure> {
    let time = now();
    let auth = headers
        .get(header::AUTHORIZATION)
        .and_then(|header| header.to_str().ok())
        .and_then(|auth| {
            verify_http_authorization(
                auth,
                &format!("{}{uri}", service.config.origin),
                method.as_str(),
                &body,
                time,
            )
        })
        .ok_or(Failure::Authorization)?;
    let data = serde_json::from_slice(&body).map_err(|_| Error::Invalid)?;
    service.store.authorize(&auth.id, auth.created_at, time)?;
    Ok((auth.pubkey, data))
}

impl Service {
    async fn deliver(&self, device: &Device, payload: &policy::Payload) -> Result<(), Failure> {
        let endpoint =
            config::endpoint(&device.endpoint, self.config.fixture).ok_or(Error::Invalid)?;
        let keys = Keys::parse(&device.public, &device.auth).ok_or(Error::Invalid)?;
        let body = serde_json::to_vec(payload).map_err(|_| Error::Invalid)?;
        let status = self
            .vapid
            .send(&self.http, endpoint, &self.config.origin, &keys, &body)
            .await
            .map_err(|()| Failure::Provider)?;
        if matches!(status.as_u16(), 404 | 410) {
            self.store.expire(device.id)?;
            self.upgrade.send_replace(());
            Err(Error::Missing.into())
        } else if status.is_success() {
            Ok(())
        } else {
            Err(Failure::Provider)
        }
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

enum Failure {
    Authorization,
    Store(Error),
    Provider,
}

impl From<Error> for Failure {
    fn from(value: Error) -> Self {
        Self::Store(value)
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        let (status, code) = match self {
            Self::Authorization => (StatusCode::UNAUTHORIZED, "authorization"),
            Self::Store(Error::Replay) => (StatusCode::CONFLICT, "replay"),
            Self::Store(Error::Devices) => (StatusCode::CONFLICT, "device-limit"),
            Self::Store(Error::Accounts) => (StatusCode::CONFLICT, "account-limit"),
            Self::Store(Error::Missing) => (StatusCode::NOT_FOUND, "missing"),
            Self::Store(Error::Busy) => (StatusCode::TOO_MANY_REQUESTS, "busy"),
            Self::Store(Error::Invalid) => (StatusCode::BAD_REQUEST, "invalid"),
            Self::Store(Error::Storage) => (StatusCode::INTERNAL_SERVER_ERROR, "storage"),
            Self::Provider => (StatusCode::BAD_GATEWAY, "provider"),
        };
        (status, Json(json!({"error": code}))).into_response()
    }
}
