//! Anonymous Blossom downloads. Four jobs, one bounded HTTP body per job.
use super::*;
use crate::browser::{abort, timer::Timer};
use lava89_core::{
    engine::{feedback::BLOSSOM_SERVERS, wire::Output as WireOutput},
    napplet::{
        ArtifactProgress, ArtifactReply, ArtifactResult, BlossomSource, Fault, MAX_ARTIFACT_BYTES,
        Manifest,
    },
};
use wasm_bindgen_futures::{JsFuture, spawn_local};
use web_sys::{
    AbortController, AbortSignal, ReadableStreamDefaultReader, ReferrerPolicy, Request,
    RequestCredentials, RequestInit, RequestMode, RequestRedirect, Response, WorkerGlobalScope,
};
#[path = "worker_napplet_cache.rs"]
mod cache;

type Key = (u64, String);
#[derive(Default)]
pub(super) struct Jobs {
    active: BTreeMap<Key, AbortController>, // at most four, including cancelled streams settling
    ready: Vec<(Key, Manifest, Vec<BlossomSource>, AbortSignal)>,
    cache: cache::Recent,
}
impl Jobs {
    pub(super) fn cancel(&self, client: u64, req: &str) {
        if let Some(controller) = self.active.get(&(client, req.to_owned())) {
            controller.abort();
        }
    }
    pub(super) fn cancel_client(&self, target: Option<u64>) {
        for ((client, _), controller) in &self.active {
            if target.is_none_or(|id| id == *client) {
                controller.abort();
            }
        }
    }
}

fn reply(h: &Host, client: u64, req: String, result: Result<(Manifest, String), Fault>) {
    let result = match result {
        Ok((manifest, html)) => ArtifactResult::Loaded {
            manifest: Box::new(manifest),
            html,
        },
        Err(fault) => ArtifactResult::Failed { fault },
    };
    h.scope.direct(
        client,
        &WireOutput::NappletArtifact(ArtifactReply { req, result }),
    );
}

pub(super) fn load(
    h: &mut Host,
    client: u64,
    req: String,
    event: serde_json::Value,
    bundled: Option<String>,
    account: Option<&str>,
) {
    if req.len() > 64 || !h.sessions.contains_key(&client) {
        return;
    }
    let key = (client, req);
    if h.napplets.active.contains_key(&key) {
        return;
    }
    let manifest = match h.engine.admit_napplet_manifest(&event) {
        Ok(manifest) => manifest,
        Err(fault) => return reply(h, client, key.1, Err(fault)),
    };
    h.wake();
    if let Some(html) = bundled {
        let result = manifest
            .verify_artifact(html.into_bytes())
            .map(|html| (manifest, html));
        return reply(h, client, key.1, result);
    }
    if let Some(html) = h.napplets.cache.get(&manifest.hash) {
        return reply(h, client, key.1, Ok((manifest, html)));
    }
    if h.napplets.active.len() >= 4 {
        return reply(h, client, key.1, Err(Fault::Busy));
    }
    let configured = account
        .filter(|key| lava89_protocol::is_pubkey(key))
        .map_or_else(
            || {
                BLOSSOM_SERVERS
                    .iter()
                    .map(|url| (*url).to_owned())
                    .collect()
            },
            |key| h.engine.upload_servers(key),
        );
    let sources = manifest.blossom_sources(&configured);
    let Ok(controller) = AbortController::new() else {
        return reply(h, client, key.1, Err(Fault::ArtifactUnavailable));
    };
    h.napplets
        .ready
        .push((key.clone(), manifest, sources, controller.signal()));
    h.napplets.active.insert(key, controller);
}

pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let ready = std::mem::take(&mut host.borrow_mut().napplets.ready);
    for (key, manifest, sources, signal) in ready {
        let weak = Rc::downgrade(host);
        spawn_local(async move {
            let progress = |host: String| {
                if let Some(state) = weak.upgrade() {
                    state.borrow().scope.direct(
                        key.0,
                        &WireOutput::NappletArtifactProgress(ArtifactProgress {
                            req: key.1.clone(),
                            host,
                        }),
                    );
                }
            };
            let result = resolve(manifest, sources, &signal, progress).await;
            if let Some(host) = weak.upgrade() {
                let mut h = host.borrow_mut();
                h.napplets.active.remove(&key);
                if !signal.aborted() && !h.stopped && h.sessions.contains_key(&key.0) {
                    if let Ok((manifest, html)) = &result {
                        h.napplets.cache.put(manifest.hash.clone(), html.clone());
                    }
                    reply(&h, key.0, key.1, result);
                }
            }
        });
    }
}

async fn resolve(
    manifest: Manifest,
    sources: Vec<BlossomSource>,
    signal: &AbortSignal,
    progress: impl Fn(String),
) -> Result<(Manifest, String), Fault> {
    if let Some(html) = cache::get(&manifest, signal).await {
        return Ok((manifest, html));
    }
    let mut fault = Fault::ArtifactUnavailable;
    for source in sources {
        if signal.aborted() {
            break;
        }
        if let Ok(url) = web_sys::Url::new(&source.url) {
            progress(url.hostname());
        }
        match download(&source, &manifest, signal)
            .await
            .and_then(|bytes| manifest.verify_artifact(bytes))
        {
            Ok(html) => {
                cache::put(&manifest.hash, &html).await;
                return Ok((manifest, html));
            }
            Err(next) if next != Fault::ArtifactUnavailable => fault = next,
            Err(_) => {}
        }
    }
    Err(fault)
}

async fn download(
    source: &BlossomSource,
    manifest: &Manifest,
    owner: &AbortSignal,
) -> Result<Vec<u8>, Fault> {
    let controller = AbortController::new().map_err(unavailable)?;
    let abort = controller.clone();
    let _owner = abort::listen(owner, move || abort.abort()).map_err(unavailable)?;
    let abort = controller.clone();
    let _timer = Timer::after(2500, move || abort.abort()).map_err(unavailable)?;
    let options = RequestInit::new();
    options.set_mode(RequestMode::Cors);
    options.set_credentials(RequestCredentials::Omit);
    options.set_referrer_policy(ReferrerPolicy::NoReferrer);
    options.set_redirect(if source.redirects {
        RequestRedirect::Follow
    } else {
        RequestRedirect::Error
    });
    options.set_signal(Some(&controller.signal()));
    let request = Request::new_with_str_and_init(&source.url, &options).map_err(unavailable)?;
    let scope: WorkerGlobalScope = js_sys::global().dyn_into().map_err(unavailable)?;
    let response: Response = JsFuture::from(scope.fetch_with_request(&request))
        .await
        .map_err(unavailable)?
        .dyn_into()
        .map_err(unavailable)?;
    if !response.ok() || (response.redirected() && !manifest.accepts_redirect(&response.url())) {
        controller.abort();
        return Err(Fault::ArtifactUnavailable);
    }
    let reader: ReadableStreamDefaultReader = response
        .body()
        .ok_or(Fault::ArtifactUnavailable)?
        .get_reader()
        .dyn_into()
        .map_err(unavailable)?;
    let bytes = read(&reader, None).await;
    if bytes.is_err() {
        controller.abort();
    }
    reader.release_lock();
    bytes
}

async fn read(
    reader: &ReadableStreamDefaultReader,
    signal: Option<&AbortSignal>,
) -> Result<Vec<u8>, Fault> {
    let mut bytes = Vec::new();
    loop {
        let item = abort::race(reader.read(), signal)
            .await
            .map_err(unavailable)?;
        if js_sys::Reflect::get(&item, &"done".into())
            .map_err(unavailable)?
            .as_bool()
            == Some(true)
        {
            return Ok(bytes);
        }
        let chunk = js_sys::Uint8Array::new(
            &js_sys::Reflect::get(&item, &"value".into()).map_err(unavailable)?,
        );
        let start = bytes.len();
        let end = start.saturating_add(chunk.length() as usize);
        if end > MAX_ARTIFACT_BYTES {
            return Err(Fault::ArtifactSize);
        }
        bytes.resize(end, 0);
        chunk.copy_to(&mut bytes[start..]);
    }
}

fn unavailable<T>(_: T) -> Fault {
    Fault::ArtifactUnavailable
}
