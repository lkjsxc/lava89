//! Bounded transport for upload, discovery and deferred processing.
use super::clock;
use lava89_core::engine::upload::{self, AttemptFailure, Deadline, Retry};
use wasm_bindgen::JsValue;
use web_sys::AbortSignal;
fn failure(error: JsValue) -> &'static str {
    match error.as_string().as_deref() {
        Some("http-timeout" | "upload-timeout") => "upload-timeout",
        Some(crate::browser::abort::CANCELLED) => crate::browser::abort::CANCELLED,
        Some("body-limit" | "invalid-utf8" | "empty-body") => "upload-response",
        _ if js_sys::Reflect::get(&error, &"name".into())
            .ok()
            .and_then(|v| v.as_string())
            .as_deref()
            == Some("AbortError") =>
        {
            "upload-timeout"
        }
        _ => "upload-network",
    }
}

pub(super) struct Failure {
    pub attempt: AttemptFailure,
    pub status: Option<u16>,
    retry_after: Option<u64>,
}
impl From<&'static str> for Failure {
    fn from(code: &'static str) -> Self {
        Self {
            attempt: code.into(),
            status: None,
            retry_after: None,
        }
    }
}
pub(super) struct Response {
    pub status: u16,
    pub body: String,
    retry_after: Option<u64>,
}

pub(super) async fn retry_wait(
    retry: &mut Retry,
    error: &Failure,
    deadline: Deadline,
    signal: &AbortSignal,
) -> Result<bool, &'static str> {
    if !error.attempt.fallback {
        return Ok(false);
    }
    let Some(ms) = retry.delay(deadline, clock(), error.retry_after) else {
        return Ok(false);
    };
    pause(ms, signal).await?;
    Ok(true)
}

async fn pause(ms: u32, signal: &AbortSignal) -> Result<(), &'static str> {
    crate::browser::promise::pause_for(ms, Some(signal))
        .await
        .map_err(|error| match error.as_string().as_deref() {
            Some(crate::browser::abort::CANCELLED) => crate::browser::abort::CANCELLED,
            _ => "internal",
        })
}

pub(super) async fn discover(server: &str, deadline: Deadline) -> Result<String, &'static str> {
    discover_for(server, deadline, None)
        .await
        .map_err(|error| error.attempt.code)
}

pub(super) async fn discover_for(
    server: &str,
    deadline: Deadline,
    signal: Option<&AbortSignal>,
) -> Result<String, Failure> {
    let mut server = server.to_owned();
    let mut retry = Retry::default();
    // NIP-96 permits delegation; cap the chain at two documents.
    for _ in 0..2 {
        let url = lava89_protocol::nip96_discovery_url(&server).ok_or("upload-discovery")?;
        let response = get(&url, deadline, signal, &mut retry)
            .await
            .map_err(|mut error| {
                if error.status.is_some() {
                    error.attempt.code = "upload-discovery";
                }
                error
            })?;
        if response.status != 200 {
            return Err("upload-discovery".into());
        }
        let value = serde_json::from_str(&response.body).map_err(|_| "upload-discovery")?;
        let parsed = lava89_protocol::parse_nip96_server_value(&value).ok_or("upload-discovery")?;
        if let Some(url) = parsed
            .api_url
            .filter(|u| lava89_core::engine::settings::valid_server(u))
        {
            return Ok(url);
        }
        server = parsed
            .delegated_to_url
            .filter(|u| lava89_core::engine::settings::valid_server(u))
            .ok_or("upload-discovery")?;
    }
    Err("upload-discovery".into())
}

pub(super) async fn send(
    endpoint: &str,
    auth: &str,
    name: &str,
    mime: &str,
    bytes: &[u8],
    blossom: bool,
    (deadline, signal): (Deadline, &AbortSignal),
) -> Result<Response, Failure> {
    crate::browser::abort::check(Some(signal)).map_err(failure)?;
    let data = js_sys::Uint8Array::from(bytes);
    let body: JsValue = if blossom {
        data.into()
    } else {
        let parts = js_sys::Array::new();
        parts.push(&data);
        let options = web_sys::BlobPropertyBag::new();
        options.set_type(mime);
        let blob = web_sys::Blob::new_with_u8_array_sequence_and_options(&parts, &options)
            .map_err(|_| "internal")?;
        let form = web_sys::FormData::new().map_err(|_| "internal")?;
        form.append_with_blob_and_filename("file", &blob, name)
            .map_err(|_| "internal")?;
        form.into()
    };
    request(
        endpoint,
        lava89_protocol::upload::method(blossom),
        (Some(&body), blossom.then_some(mime), Some(auth)),
        deadline,
        Some(signal),
    )
    .await
}

pub(super) async fn processed(
    mut response: Response,
    deadline: Deadline,
    signal: &AbortSignal,
) -> Result<String, &'static str> {
    crate::browser::abort::check(Some(signal)).map_err(failure)?;
    let value: serde_json::Value =
        serde_json::from_str(&response.body).map_err(|_| "upload-response")?;
    // A 202 may already contain usable final metadata.
    if value["status"] == "success" && value["nip94_event"].is_object() {
        return Ok(response.body);
    }
    let url = value["processing_url"]
        .as_str()
        .filter(|u| lava89_core::engine::settings::valid_server(u))
        .ok_or("upload-response")?;
    let mut retry = Retry::default();
    for _ in 0..6 {
        let delay = response.retry_after.unwrap_or_default().max(1000);
        pause(deadline.pause(clock(), delay)?, signal).await?;
        response = get(url, deadline, Some(signal), &mut retry)
            .await
            .map_err(|error| error.attempt.code)?;
        let value: serde_json::Value =
            serde_json::from_str(&response.body).map_err(|_| "upload-response")?;
        if value["status"] == "success" {
            return Ok(response.body);
        }
        if value["status"] != "processing" {
            return Err("upload-response");
        }
    }
    Err("upload-timeout")
}

async fn get(
    url: &str,
    deadline: Deadline,
    signal: Option<&AbortSignal>,
    retry: &mut Retry,
) -> Result<Response, Failure> {
    loop {
        let result = request(url, "GET", (None, None, None), deadline, signal).await;
        // A settings capability check keeps its existing single request per URL.
        match (signal, &result) {
            (Some(signal), Err(error)) if retry_wait(retry, error, deadline, signal).await? => {}
            _ => return result,
        }
    }
}

async fn request(
    url: &str,
    method: &str,
    payload: (Option<&JsValue>, Option<&str>, Option<&str>),
    deadline: Deadline,
    signal: Option<&AbortSignal>,
) -> Result<Response, Failure> {
    let mut head = None;
    let result = crate::browser::http::request_upload(
        url,
        method,
        payload,
        deadline.wait(clock(), 30_000)?,
        signal,
        &mut head,
    )
    .await;
    let status = head.as_ref().map(|head| head.status);
    let retry_after = head
        .and_then(|head| head.retry_after)
        .and_then(|value| upload::retry_after_ms(&value, super::now()));
    if let Some(status) = status {
        upload::status(status).map_err(|attempt| Failure {
            attempt,
            status: Some(status),
            retry_after,
        })?;
    }
    let response = result.map_err(|error| {
        let code = failure(error);
        // Successful upload headers mean the host may already have the file.
        if (method == "GET" || status.is_none())
            && matches!(code, "upload-network" | "upload-timeout")
        {
            Failure {
                attempt: AttemptFailure::transient(code),
                status: None,
                retry_after,
            }
        } else {
            code.into()
        }
    })?;
    Ok(Response {
        status: response.status,
        body: response.body,
        retry_after,
    })
}
