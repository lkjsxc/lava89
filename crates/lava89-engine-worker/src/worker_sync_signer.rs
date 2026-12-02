//! Sync-only extension correlation: the initiating page owns consent and the shared signer slot.
use super::*;
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};

pub(super) fn receive(
    h: &mut Host,
    client: u64,
    call: &str,
    value: Option<&str>,
    error: Option<&str>,
) {
    let Some(resolve) = h
        .record_sync
        .signer_calls
        .remove(&(client, call.to_owned()))
    else {
        return;
    };
    let answer = if let Some(value) = value.filter(|value| value.len() <= 48 * 1024) {
        serde_json::json!({"value": value})
    } else {
        serde_json::json!({"error": error.unwrap_or("signer-refused")})
    };
    let _ = resolve.call1(&JsValue::NULL, &answer.to_string().into());
}

async fn request(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    operation: &str,
    data: String,
) -> Result<String, &'static str> {
    check(&host.borrow(), job)?;
    let call = lava89_nips::hex(&crate::browser::random_bytes::<16>()?);
    let key = (job.key.0, call.clone());
    let promise = js_sys::Promise::new(&mut |resolve, _| {
        let mut h = host.borrow_mut();
        h.record_sync.signer_calls.insert(key.clone(), resolve);
        h.scope.direct(
            job.key.0,
            &O::SyncSigner(lava89_core::engine::sync::SignerMessage {
                req: job.key.1.clone(),
                call: call.clone(),
                account: job.account.clone(),
                operation: operation.into(),
                data: data.clone(),
                expires_at: crate::measure::epoch_now() + 60_000,
                weight: lava89_core::engine::signer_orchestration::SignerWork::Background.weight(),
            }),
        );
    });
    let reply = crate::browser::promise::bounded_ms_for(
        promise,
        60_000,
        "signer-timeout",
        || {},
        Some(&job.signal),
    )
    .await;
    host.borrow_mut().record_sync.signer_calls.remove(&key);
    check(&host.borrow(), job)?;
    let raw = reply
        .map_err(|_| "signer-timeout")?
        .as_string()
        .ok_or("signer-refused")?;
    let answer: serde_json::Value = serde_json::from_str(&raw).map_err(|_| "signer-refused")?;
    if let Some(value) = answer["value"].as_str() {
        return Ok(value.to_owned());
    }
    Err(match answer["error"].as_str() {
        Some("unsupported") => "unsupported",
        Some("signer-timeout") => "signer-timeout",
        Some("signer-missing") => "signer-missing",
        Some("cancelled") => "cancelled",
        _ => "signer-refused",
    })
}

pub(super) async fn crypt(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    operation: &str,
    data: &str,
) -> Result<String, &'static str> {
    {
        let h = host.borrow();
        check(&h, job)?;
        if let Some(value) = h.accounts.crypt(
            &job.account,
            &job.account,
            operation,
            data,
            &crate::browser::random_bytes()?,
        )? {
            return Ok(value);
        }
    }
    request(host, job, operation, data.to_owned()).await
}

pub(super) async fn sign(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    event: UnsignedNostrEvent,
) -> Result<NostrEvent, &'static str> {
    {
        let h = host.borrow();
        check(&h, job)?;
        if let Some(signed) = h.accounts.sign(&event)? {
            return Ok(signed);
        }
    }
    let data = serde_json::to_string(&event).map_err(|_| "internal")?;
    let raw = request(host, job, "sign", data).await?;
    let signed =
        lava89_protocol::parse_nostr_event_json(&raw, None).map_err(|_| "signer-refused")?;
    lava89_core::actions::validate_signed_event(&event, &signed).map_err(|_| "signer-refused")?;
    Ok(signed)
}
