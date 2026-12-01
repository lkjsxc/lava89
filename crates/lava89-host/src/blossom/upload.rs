use super::*;
use axum::http::request::Parts;

pub(super) async fn handle(app: &App, parts: Parts, body: Body) -> ResultResponse {
    if parts.method != Method::HEAD && parts.method != Method::PUT {
        return Ok((
            StatusCode::METHOD_NOT_ALLOWED,
            [(header::ALLOW, "HEAD, PUT, OPTIONS")],
        )
            .into_response());
    }
    let authorized = auth::authorize(&parts.headers, now(), &app.allowed)?;
    if parts.headers.contains_key("x-sha-256")
        && auth::one(&parts.headers, "x-sha-256") != Some(authorized.as_str())
    {
        return Err(Failure(
            StatusCode::CONFLICT,
            "Hash does not match authorization",
        ));
    }
    if parts.method == Method::HEAD {
        if auth::one(&parts.headers, "x-sha-256") != Some(authorized.as_str()) {
            return Err(BAD);
        }
        mime_header(&parts.headers, "x-content-type")?;
        let size = size_header(&parts.headers, "x-content-length")?;
        app.store
            .lock()
            .map_err(|_| UNAVAILABLE)?
            .preflight(&authorized, size)?;
        return Ok(StatusCode::OK.into_response());
    }
    mime_header(&parts.headers, header::CONTENT_TYPE.as_str())?;
    let size = if parts.headers.contains_key(header::CONTENT_LENGTH) {
        Some(size_header(
            &parts.headers,
            header::CONTENT_LENGTH.as_str(),
        )?)
    } else {
        None
    };
    let bytes = to_bytes(body, MAX_BYTES).await.map_err(|_| TOO_BIG)?;
    if bytes.is_empty()
        || size.is_some_and(|s| s != bytes.len() as u64)
        || std::str::from_utf8(&bytes).is_err()
    {
        return Err(BAD);
    }
    if format!("{:x}", Sha256::digest(&bytes)) != authorized {
        return Err(Failure(
            StatusCode::CONFLICT,
            "Body hash does not match authorization",
        ));
    }
    let store = app.store.clone();
    let digest = authorized.clone();
    let length = bytes.len();
    let (created, uploaded) = tokio::task::spawn_blocking(move || {
        store.lock().map_err(|_| UNAVAILABLE)?.put(&digest, &bytes)
    })
    .await
    .map_err(|_| UNAVAILABLE)??;
    let descriptor = serde_json::json!({
        "url": format!("https://{}/{}", auth::DOMAIN, authorized),
        "sha256": authorized, "size": length, "type": MIME, "uploaded": uploaded
    });
    Ok((
        if created {
            StatusCode::CREATED
        } else {
            StatusCode::OK
        },
        axum::Json(descriptor),
    )
        .into_response())
}
