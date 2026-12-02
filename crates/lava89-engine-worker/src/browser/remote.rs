//! Short-lived NIP-46 RPC sockets, closed on success, failure and 60s timeout.
use super::{
    promise,
    socket::{Socket, SocketEvent},
    timer::Timer,
};
use lava89_core::engine::bunker::RpcRoutes;
use lava89_protocol::{
    RelayMessage,
    remote::{AuthUrl, Remote, Response},
};
use serde_json::json;
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::JsValue;
pub type ChallengeHandler = Rc<dyn Fn(AuthUrl) -> Result<(), &'static str>>;
const CONNECT_WAIT_MS: u32 = 10_000;
type SocketSlot = Rc<RefCell<Option<Socket>>>;
type SocketSlots = Rc<RefCell<Vec<(usize, SocketSlot)>>>;
struct Cleanup(SocketSlots);
impl Drop for Cleanup {
    fn drop(&mut self) {
        for (_, slot) in self.0.borrow_mut().drain(..) {
            slot.borrow_mut().take();
        }
    }
}

fn reject_unavailable(routes: &RpcRoutes, settled: &Cell<bool>, reject: &js_sys::Function) {
    if !routes.viable() && !settled.replace(true) {
        let _ = reject.call1(&JsValue::NULL, &"signer-missing".into());
    }
}

pub async fn rpc_for_signal(
    remote: &Remote,
    method: &str,
    params: Vec<String>,
    ms: u32,
    signal: Option<&web_sys::AbortSignal>,
) -> Result<String, &'static str> {
    rpc_mode(remote, method, params, ms, signal, false, None).await
}
pub async fn rpc_owned(
    remote: &Remote,
    method: &str,
    params: Vec<String>,
    ms: u32,
    signal: Option<&web_sys::AbortSignal>,
    private: bool,
    challenge: ChallengeHandler,
) -> Result<String, &'static str> {
    rpc_mode(remote, method, params, ms, signal, private, Some(challenge)).await
}
async fn rpc_mode(
    remote: &Remote,
    method: &str,
    params: Vec<String>,
    ms: u32,
    signal: Option<&web_sys::AbortSignal>,
    private: bool,
    challenge: Option<ChallengeHandler>,
) -> Result<String, &'static str> {
    super::abort::check(signal).map_err(|_| super::abort::CANCELLED)?;
    let id = lava89_protocol::upload::hash(lava89_protocol::generate_secret_key().as_bytes());
    let event = remote
        .request(&id, method, params, js_sys::Date::now() as u64 / 1000)
        .ok_or("internal")?;
    let slots: SocketSlots = Rc::default();
    let _cleanup = Cleanup(slots.clone());
    let request=json!(["REQ",id,{"kinds":[24133],"authors":[remote.peer],"#p":[remote.client().ok_or("internal")?],"since":event.created_at.saturating_sub(60)}]).to_string();
    let publication = json!(["EVENT", event]).to_string();
    let routes = Rc::new(RefCell::new(RpcRoutes::new(remote.relays.len())));
    let settled = Rc::new(Cell::new(false));
    let mut connect_timeout = None;
    let done = js_sys::Promise::new(&mut |resolve, reject| {
        for (index, url) in remote.relays.iter().enumerate() {
            let session = remote.clone();
            let challenge = challenge.clone();
            let settled = settled.clone();
            let routes = routes.clone();
            let event_id = event.id.clone();
            let id = id.clone();
            let resolve = resolve.clone();
            let reject = reject.clone();
            let slot: SocketSlot = Rc::default();
            let socket_slot = slot.clone();
            let request = request.clone();
            let publication = publication.clone();
            let disconnected = routes.clone();
            let result = Socket::connect(url, move |event| match event {
                SocketEvent::Open => {
                    if let Some(s) = socket_slot.borrow().as_ref() {
                        routes
                            .borrow_mut()
                            .opened(index, s.send(&request), s.send(&publication));
                        reject_unavailable(&routes.borrow(), &settled, &reject);
                    }
                }
                SocketEvent::Message(raw) if !settled.get() && raw.len() <= 2 * 1024 * 1024 => {
                    match lava89_protocol::parse_relay_message(&raw, None) {
                        Ok(RelayMessage::Ok {
                            event_id: ack,
                            accepted,
                            ..
                        }) if ack == event_id => {
                            routes.borrow_mut().acknowledged(index, accepted);
                        }
                        Ok(RelayMessage::Closed {
                            subscription_id, ..
                        }) if subscription_id == id => {
                            routes.borrow_mut().reply_closed(index);
                        }
                        Ok(RelayMessage::Event { event, .. }) => {
                            let Some(result) = session.classify_response(&event, &id, private)
                            else {
                                return;
                            };
                            match result {
                                Response::Authenticate(url) => {
                                    let result = challenge
                                        .as_ref()
                                        .map_or(Err("unsupported"), |callback| callback(url));
                                    if let Err(code) = result {
                                        settled.set(true);
                                        let value = match code {
                                            "unsupported" => "bunker-auth-unsupported",
                                            "too-large" => "bunker-auth-limited",
                                            "offline" => "bunker-auth-revoked",
                                            "signer-timeout" => "bunker-auth-timeout",
                                            _ => "signer-refused",
                                        };
                                        let _ = reject.call1(&JsValue::NULL, &value.into());
                                    }
                                }
                                Response::Complete(result) => {
                                    settled.set(true);
                                    match result {
                                        Ok(value) => {
                                            let _ = resolve.call1(&JsValue::NULL, &value.into());
                                        }
                                        Err(code) => {
                                            let _ = reject.call1(&JsValue::NULL, &code.into());
                                        }
                                    }
                                }
                            }
                        }
                        _ => {}
                    }
                    reject_unavailable(&routes.borrow(), &settled, &reject);
                }
                SocketEvent::Closed(_) => {
                    routes.borrow_mut().disconnected(index);
                    reject_unavailable(&routes.borrow(), &settled, &reject);
                }
                SocketEvent::Message(_) => {}
            });
            if let Ok(socket) = result {
                *slot.borrow_mut() = Some(socket);
                slots.borrow_mut().push((index, slot));
            } else {
                disconnected.borrow_mut().disconnected(index);
            }
        }
        reject_unavailable(&routes.borrow(), &settled, &reject);
        if ms > CONNECT_WAIT_MS && !settled.get() {
            let (slots, routes, settled) = (slots.clone(), routes.clone(), settled.clone());
            connect_timeout = Timer::after(CONNECT_WAIT_MS, move || {
                let mut routes = routes.borrow_mut();
                for (index, slot) in slots.borrow().iter() {
                    if routes.connecting(*index) {
                        routes.disconnected(*index);
                        slot.borrow_mut().take();
                    }
                }
                reject_unavailable(&routes, &settled, &reject);
            })
            .ok();
        }
    });
    let _parent = signal
        .map(|signal| {
            let slots = slots.clone();
            super::abort::listen(signal, move || {
                for (_, slot) in slots.borrow_mut().drain(..) {
                    slot.borrow_mut().take();
                }
            })
        })
        .transpose()
        .map_err(|_| "internal")?;
    let result = promise::bounded_ms_for(
        done,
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
    drop(connect_timeout);
    result
        .map_err(|e| {
            if e.as_string().as_deref() == Some("bunker-auth-unsupported") {
                "unsupported"
            } else if e.as_string().as_deref() == Some("bunker-auth-limited") {
                "too-large"
            } else if e.as_string().as_deref() == Some("bunker-auth-revoked") {
                "offline"
            } else if e.as_string().as_deref() == Some("bunker-auth-timeout") {
                if private {
                    "signer-timeout"
                } else {
                    "signer-missing"
                }
            } else if e.as_string().as_deref() == Some(super::abort::CANCELLED) {
                super::abort::CANCELLED
            } else if private && e.as_string().as_deref() == Some("signer-timeout") {
                "signer-timeout"
            } else if private && e.as_string().as_deref() == Some("unsupported") {
                "unsupported"
            } else if e.as_string().as_deref() == Some("signer-refused") {
                "signer-refused"
            } else {
                "signer-missing"
            }
        })?
        .as_string()
        .ok_or("signer-refused")
}
