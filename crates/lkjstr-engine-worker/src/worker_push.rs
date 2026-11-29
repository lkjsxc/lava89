//! An explicit, exact same-origin request through the account's normal signer.
use super::*;
use lkjstr_core::engine::{
    upload::Deadline,
    wire::{
        Input, Session,
        actions::{Action, PushMode},
    },
};
use lkjstr_protocol::nip98::{
    HttpAuthInput, http_auth_event, http_payload_hash, nostr_authorization_header,
};
use web_sys::{AbortController, AbortSignal};

#[derive(Default)]
pub(super) struct State {
    // Eight requests across all attached clients, one per account.
    jobs: BTreeMap<(u64, String), (String, AbortController)>,
}

pub(super) fn input(h: &mut Host, client: u64, input: &Input) -> bool {
    let Input::Act {
        req,
        action:
            Action::PushRequest {
                account,
                mode,
                body,
            },
    } = input
    else {
        return false;
    };
    if h.push.jobs.contains_key(&(client, req.clone())) {
        return true;
    }
    let start = (|| {
        if h.push.jobs.len() >= 8 || h.push.jobs.values().any(|(key, _)| key == account) {
            return Err("push-busy");
        }
        authority(h, client, account)?;
        mode.request(body)?;
        let controller = AbortController::new().map_err(|_| "internal")?;
        let weak = h.schedule.host.clone();
        let req = req.clone();
        let account = account.clone();
        let (mode, body) = (*mode, body.clone());
        let signal = controller.signal();
        h.push
            .jobs
            .insert((client, req.clone()), (account.clone(), controller));
        wasm_bindgen_futures::spawn_local(async move {
            let Some(host) = weak.upgrade() else { return };
            let result = request(&host, client, &req, (&account, mode, &body), &signal).await;
            let mut h = host.borrow_mut();
            if h.push.jobs.remove(&(client, req.clone())).is_some() && !h.stopped {
                let out = match result {
                    Ok(()) => Session::accepted(req),
                    Err(code) => Session::failure(req, code),
                };
                h.scope.direct(client, &out);
            }
        });
        Ok(())
    })();
    if let Err(code) = start {
        h.scope.direct(client, &Session::failure(req.clone(), code));
    }
    true
}

pub(super) fn cancel(h: &mut Host, client: Option<u64>) {
    h.push.jobs.retain(|(id, _), (_, controller)| {
        let keep = client.is_some_and(|client| client != *id);
        if !keep {
            controller.abort();
        }
        keep
    });
}

fn authority(h: &Host, client: u64, account: &str) -> Result<u64, &'static str> {
    if h.stopped || !h.sessions.contains_key(&client) {
        return Err("offline");
    }
    h.accounts.require_signer(account)?;
    h.accounts
        .entries
        .iter()
        .find(|a| a.pubkey == account)
        .map(|a| a.authority())
        .ok_or("signed-out")
}

async fn request(
    host: &Rc<RefCell<Host>>,
    client: u64,
    req: &str,
    (account, mode, body): (&str, PushMode, &str),
    signal: &AbortSignal,
) -> Result<(), &'static str> {
    let saved = authority(&host.borrow(), client, account)?;
    let (method, path) = mode.request(body)?;
    let location =
        js_sys::Reflect::get(&js_sys::global(), &"location".into()).map_err(|_| "internal")?;
    let origin = js_sys::Reflect::get(&location, &"origin".into())
        .ok()
        .and_then(|s| s.as_string())
        .ok_or("internal")?;
    let url = format!("{origin}{path}");
    let deadline = Deadline::within(uploads::clock(), 60_000);
    let mut event = http_auth_event(&HttpAuthInput {
        pubkey: account,
        url: &url,
        method,
        payload_hash: Some(&http_payload_hash(body.as_bytes())),
        now: Some(crate::measure::epoch_now() / 1000),
    });
    let nonce = crate::browser::random_bytes::<16>()?;
    event
        .tags
        .push(vec!["nonce".into(), lkjstr_nips::hex(&nonce)]);
    let signed =
        uploads::signing::sign_detailed_for(host, client, deadline, event, Some(signal), Some(req))
            .await?;
    if authority(&host.borrow(), client, account)? != saved {
        return Err("signed-out");
    }
    let send_ms = deadline.wait(uploads::clock(), 15_000)?;
    let auth = nostr_authorization_header(&signed).map_err(|_| "internal")?;
    let response = crate::browser::http::request_for_signal(
        &url,
        "application/json",
        1024,
        method,
        (
            Some(&JsValue::from_str(body)),
            Some("application/json"),
            Some(&auth),
        ),
        send_ms,
        Some(signal),
    )
    .await
    .map_err(|_| "push-network")?;
    if response.status == 204 {
        return Ok(());
    }
    let error = serde_json::from_str::<serde_json::Value>(&response.body).ok();
    Err(
        match error.as_ref().and_then(|json| json["error"].as_str()) {
            Some("device-limit") => "push-device-limit",
            Some("account-limit") => "push-account-limit",
            Some("missing") => "push-missing",
            Some("busy") => "push-busy",
            _ => "push-network",
        },
    )
}
