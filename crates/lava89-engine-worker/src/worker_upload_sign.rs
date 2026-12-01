//! Upload authorization uses the same exact-event checks for every signer.
use super::*;
use lava89_core::engine::{signer_orchestration::SignerWork, wire::Output as W};
use lava89_protocol::UnsignedNostrEvent;
pub(in crate::worker) async fn relay_auth(
    host: &Rc<RefCell<Host>>,
    id: u64,
    deadline: Deadline,
    event: UnsignedNostrEvent,
    work: SignerWork,
    signal: &web_sys::AbortSignal,
) -> Result<lava89_protocol::NostrEvent, &'static str> {
    sign_mode(
        host,
        id,
        deadline,
        event,
        Some(signal),
        None,
        Mode::RelayAuth(work),
    )
    .await
}
pub(in crate::worker) async fn sign_for(
    host: &Rc<RefCell<Host>>,
    id: u64,
    deadline: Deadline,
    event: UnsignedNostrEvent,
    signal: Option<&web_sys::AbortSignal>,
    action_req: Option<&str>,
) -> Result<lava89_protocol::NostrEvent, &'static str> {
    sign_mode(host, id, deadline, event, signal, action_req, Mode::Public).await
}
pub(in crate::worker) async fn sign_detailed_for(
    host: &Rc<RefCell<Host>>,
    id: u64,
    deadline: Deadline,
    event: UnsignedNostrEvent,
    signal: Option<&web_sys::AbortSignal>,
    action_req: Option<&str>,
) -> Result<lava89_protocol::NostrEvent, &'static str> {
    sign_mode(host, id, deadline, event, signal, action_req, Mode::Private).await
}
pub(in crate::worker) async fn private_sign(
    host: &Rc<RefCell<Host>>,
    id: u64,
    deadline: Deadline,
    event: UnsignedNostrEvent,
) -> Result<lava89_protocol::NostrEvent, &'static str> {
    sign_mode(host, id, deadline, event, None, None, Mode::Private).await
}
enum Mode {
    RelayAuth(SignerWork),
    Public,
    Private,
}
async fn sign_mode(
    host: &Rc<RefCell<Host>>,
    id: u64,
    deadline: Deadline,
    event: UnsignedNostrEvent,
    signal: Option<&web_sys::AbortSignal>,
    action_req: Option<&str>,
    mode: Mode,
) -> Result<lava89_protocol::NostrEvent, &'static str> {
    let private = matches!(mode, Mode::Private);
    crate::browser::abort::check(signal).map_err(|_| crate::browser::abort::CANCELLED)?;
    let remote = host.borrow().accounts.remote(&event.pubkey);
    if let Some(remote) = remote {
        let params = vec![serde_json::to_string(&event).map_err(|_| "internal")?];
        let ms = deadline.wait(clock(), 60_000)?;
        let raw = if matches!(mode, Mode::RelayAuth(_)) {
            // Relay AUTH has no proven initiating page. Preauthorized signing still works;
            // an interactive auth URL is refused rather than disclosed to an arbitrary tab.
            crate::browser::remote::rpc_for_signal(&remote, "sign_event", params, ms, signal).await
        } else {
            bunker::call(
                host,
                &remote,
                bunker::Call {
                    client: id,
                    account: Some(&event.pubkey),
                    captured: None,
                    action_req,
                    method: "sign_event",
                    ms,
                    private,
                    signal,
                },
                params,
            )
            .await
        }?;
        let signed =
            lava89_protocol::parse_nostr_event_json(&raw, None).map_err(|_| "signer-refused")?;
        lava89_core::actions::validate_signed_event(&event, &signed)
            .map_err(|_| "signer-refused")?;
        return Ok(signed);
    }
    deadline.wait(clock(), 1)?;
    let local = host.borrow().accounts.sign(&event)?;
    if let Some(event) = local {
        return Ok(event);
    }
    let ms = deadline.wait(clock(), 60_000)?;
    let nonce = crate::browser::random_bytes::<16>()?;
    let req = {
        let mut h = host.borrow_mut();
        h.auth_next = h.auth_next.checked_add(1).ok_or("internal")?;
        format!("upload-auth-{}-{}", h.auth_next, lava89_nips::hex(&nonce))
    };
    let promise = js_sys::Promise::new(&mut |resolve, _| {
        let mut h = host.borrow_mut();
        h.upload_auth
            .insert((id, req.clone()), (event.clone(), resolve));
        h.scope.direct(
            id,
            &W::extension_sign(
                req.clone(),
                &event,
                action_req,
                match mode {
                    Mode::RelayAuth(work) => work,
                    _ => SignerWork::UserAction,
                },
                crate::measure::epoch_now() + u64::from(ms),
            ),
        );
    });
    let result = crate::browser::promise::bounded_ms_for(
        promise,
        ms,
        if private {
            "signer-timeout"
        } else {
            "signer-missing"
        },
        || {},
        signal,
    )
    .await;
    {
        let mut h = host.borrow_mut();
        if h.upload_auth.remove(&(id, req.clone())).is_some() && !h.stopped {
            h.scope.direct(id, &W::SignCancel { req });
        }
    }
    let raw = result
        .map_err(|error| {
            if error.as_string().as_deref() == Some(crate::browser::abort::CANCELLED) {
                crate::browser::abort::CANCELLED
            } else if private && error.as_string().as_deref() == Some("signer-timeout") {
                "signer-timeout"
            } else {
                "signer-missing"
            }
        })?
        .as_string()
        .ok_or("signer-refused")?;
    let signed =
        lava89_protocol::parse_nostr_event_json(&raw, None).map_err(|_| "signer-refused")?;
    lava89_core::actions::validate_signed_event(&event, &signed).map_err(|_| "signer-refused")?;
    Ok(signed)
}
