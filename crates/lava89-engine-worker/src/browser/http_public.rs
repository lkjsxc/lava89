//! Anonymous bounded GETs for untrusted public metadata and unpaid zap callbacks.
use super::{abort, timer::Timer};
use lava89_core::engine::check::Error;
use lava89_nips::identity::HttpResponse;
use wasm_bindgen::{JsCast, JsValue};
use web_sys::{
    AbortController, AbortSignal, ReadableStreamDefaultReader, Request, RequestInit,
    RequestRedirect, Response,
};

// Own the native request and stream across all fallible conversions and awaits.
struct Transfer<'a> {
    controller: &'a AbortController,
    reader: Option<ReadableStreamDefaultReader>,
    complete: bool,
}
impl Drop for Transfer<'_> {
    fn drop(&mut self) {
        if !self.complete {
            self.controller.abort();
        }
        if let Some(reader) = &self.reader {
            reader.release_lock();
        }
    }
}

pub async fn get(
    url: &str,
    ms: u32,
    signal: &AbortSignal,
) -> Result<lava89_nips::identity::HttpResponse, JsValue> {
    request(url, ms, signal, false).await
}

pub async fn check(url: &str, ms: u32, signal: &AbortSignal) -> Result<HttpResponse, Error> {
    request(url, ms, signal, true)
        .await
        .map_err(|error| match error.as_string().as_deref() {
            Some("http-timeout") => Error::Timeout,
            Some("body-limit") => Error::TooLarge,
            Some("invalid-utf8" | "empty-body") => Error::InvalidDocument,
            _ if signal.aborted() => Error::Cancelled,
            _ => Error::FetchBlockedOrNetwork,
        })
}

async fn request(
    url: &str,
    ms: u32,
    signal: &AbortSignal,
    diagnostic: bool,
) -> Result<HttpResponse, JsValue> {
    abort::check(Some(signal))?;
    let controller = AbortController::new()?;
    let linked = controller.clone();
    let _parent = abort::listen(signal, move || linked.abort())?;
    let options = RequestInit::new();
    options.set_method("GET");
    options.set_signal(Some(&controller.signal()));
    options.set_redirect(RequestRedirect::Error);
    for (key, value) in [
        ("credentials", "omit"),
        ("referrerPolicy", "no-referrer"),
        ("cache", "no-store"),
    ] {
        js_sys::Reflect::set(options.as_ref(), &key.into(), &value.into())?;
    }
    let request = Request::new_with_str_and_init(url, &options)?;
    request.headers().set("Accept", "application/json")?;
    let cancel = controller.clone();
    let _timer = Timer::after(ms, move || cancel.abort())?;
    let global = js_sys::global();
    let fetch: js_sys::Function = js_sys::Reflect::get(&global, &"fetch".into())?.dyn_into()?;
    let mut transfer = Transfer {
        controller: &controller,
        reader: None,
        complete: false,
    };
    let pending: js_sys::Promise = fetch.call1(&global, &request)?.dyn_into()?;
    // One absolute timer wakes both header and body waits even for stalled streams.
    let inner = controller.signal();
    let classify = |e: JsValue| {
        if inner.aborted() && !signal.aborted() {
            JsValue::from_str("http-timeout")
        } else {
            e
        }
    };
    let response: Response = abort::race(pending, Some(&inner))
        .await
        .map_err(classify)?
        .dyn_into()?;
    if diagnostic && response.status() != 200 {
        return Ok(HttpResponse {
            status: response.status(),
            final_url: response.url(),
            body: String::new(),
        });
    }
    let reader = transfer.reader.insert(
        response
            .body()
            .ok_or_else(|| JsValue::from_str("empty-body"))?
            .get_reader()
            .dyn_into()?,
    );
    let mut bytes = vec![];
    loop {
        // The internal deadline signal also wakes a deliberately stalled body.
        let chunk = abort::race(reader.read(), Some(&inner))
            .await
            .map_err(classify)?;
        if js_sys::Reflect::get(&chunk, &"done".into())?.as_bool() == Some(true) {
            break;
        }
        let chunk: js_sys::Uint8Array =
            js_sys::Reflect::get(&chunk, &"value".into())?.dyn_into()?;
        if bytes.len().saturating_add(chunk.length() as usize)
            > lava89_core::engine::zaps::MAX_RESPONSE_BYTES
        {
            return Err("body-limit".into());
        }
        let start = bytes.len();
        bytes.resize(start + chunk.length() as usize, 0);
        chunk.copy_to(&mut bytes[start..]);
    }
    let body = String::from_utf8(bytes).map_err(|_| JsValue::from_str("invalid-utf8"))?;
    transfer.complete = true;
    Ok(HttpResponse {
        status: response.status(),
        final_url: response.url(),
        body,
    })
}
