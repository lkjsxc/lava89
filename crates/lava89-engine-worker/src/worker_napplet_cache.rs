//! Same-origin artifact cache. Only a matching digest can supply runtime bytes.
use super::read;
use crate::browser::promise::bounded_ms_for;
use js_sys::{Array, Promise};
use lava89_core::napplet::Manifest;
use std::collections::VecDeque;
use wasm_bindgen::{JsCast, JsValue};
use web_sys::{
    AbortSignal, Cache, ReadableStreamDefaultReader, Request, Response, WorkerGlobalScope,
};

const NAME: &str = "lava89-napplet-artifacts";
const ENTRIES: usize = 16; // Up to 32 MiB in CacheStorage and the same limit in hot memory.

#[derive(Default)]
pub(super) struct Recent(VecDeque<(String, String)>);

impl Recent {
    pub(super) fn get(&mut self, hash: &str) -> Option<String> {
        let at = self.0.iter().position(|(key, _)| key == hash)?;
        let entry = self.0.remove(at)?;
        let html = entry.1.clone();
        self.0.push_back(entry);
        Some(html)
    }

    pub(super) fn put(&mut self, hash: String, html: String) {
        self.0.retain(|(key, _)| key != &hash);
        self.0.push_back((hash, html));
        if self.0.len() > ENTRIES {
            self.0.pop_front();
        }
    }
}

async fn wait(work: Promise, signal: Option<&AbortSignal>) -> Option<JsValue> {
    bounded_ms_for(work, 400, "napplet artifact cache", || {}, signal)
        .await
        .ok()
}

fn key(hash: &str) -> String {
    format!("/.lava89/napplet-artifact/{hash}")
}

async fn open(signal: Option<&AbortSignal>) -> Option<Cache> {
    let scope: WorkerGlobalScope = js_sys::global().dyn_into().ok()?;
    wait(scope.caches().ok()?.open(NAME), signal)
        .await?
        .dyn_into()
        .ok()
}

pub(super) async fn get(manifest: &Manifest, signal: &AbortSignal) -> Option<String> {
    let cache = open(Some(signal)).await?;
    let response: Response = wait(cache.match_with_str(&key(&manifest.hash)), Some(signal))
        .await?
        .dyn_into()
        .ok()?;
    let reader: ReadableStreamDefaultReader = response.body()?.get_reader().dyn_into().ok()?;
    let bytes = read(&reader, Some(signal)).await;
    if bytes.is_err() {
        wait(reader.cancel(), None).await;
    }
    reader.release_lock();
    manifest.verify_artifact(bytes.ok()?).ok()
}

pub(super) async fn put(hash: &str, html: &str) -> Option<()> {
    let cache = open(None).await?;
    let key = key(hash);
    let keys: Array = wait(cache.keys(), None).await?.dyn_into().ok()?;
    let keys: Vec<Request> = keys
        .iter()
        .filter_map(|value| value.dyn_into().ok())
        .collect();
    // Make room before starting the browser's write, which can outlive its caller's timeout.
    let additional = usize::from(!keys.iter().any(|request| request.url().ends_with(&key)));
    let deletes = Array::new();
    for oldest in keys
        .iter()
        .take((keys.len() + additional).saturating_sub(ENTRIES))
    {
        deletes.push(&cache.delete_with_request(oldest));
    }
    if deletes.length() > 0 {
        wait(Promise::all(&deletes), None).await?;
    }
    let response = Response::new_with_opt_str(Some(html)).ok()?;
    wait(cache.put_with_str(&key, &response), None).await?;
    Some(())
}
