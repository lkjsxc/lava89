//! A bounded subscription for the unsolicited client-initiated connect reply.
use super::{
    promise,
    socket::{Socket, SocketEvent},
};
use lkjstr_protocol::{
    RelayMessage,
    remote::{Remote, pairing::Pending},
};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::JsValue;

pub async fn listen(
    pending: &Pending,
    ms: u32,
    signal: &web_sys::AbortSignal,
) -> Result<Remote, &'static str> {
    super::abort::check(Some(signal)).map_err(|_| "cancelled")?;
    let candidate = Rc::new(RefCell::new(None));
    let mut slots = Vec::new();
    let req = serde_json::json!(["REQ", "connect", {"kinds":[24133],"#p":[pending.client()],"since":pending.created_at.saturating_sub(60_000)/1000}]).to_string();
    let remaining = Rc::new(Cell::new(pending.relays().len()));
    let done = js_sys::Promise::new(&mut |resolve, reject| {
        for relay in pending.relays() {
            let slot: Rc<RefCell<Option<Socket>>> = Rc::default();
            let sender = slot.clone();
            let pending = pending.clone();
            let req = req.clone();
            let answer = candidate.clone();
            let remaining = remaining.clone();
            let resolve = resolve.clone();
            let reject = reject.clone();
            let failed = remaining.clone();
            let fail = reject.clone();
            let socket = Socket::connect(relay, move |event| match event {
                SocketEvent::Open => {
                    if let Some(socket) = sender.borrow().as_ref() {
                        socket.send(&req);
                    }
                }
                SocketEvent::Message(raw)
                    if raw.len() <= 64 * 1024 && answer.borrow().is_none() =>
                {
                    if let Ok(RelayMessage::Event {
                        event,
                        subscription_id,
                    }) = lkjstr_protocol::parse_relay_message(&raw, None)
                        && subscription_id == "connect"
                        && let Some(remote) = pending.accept(&event, js_sys::Date::now() as u64)
                    {
                        *answer.borrow_mut() = Some(remote);
                        let _ = resolve.call0(&JsValue::NULL);
                    }
                }
                SocketEvent::Closed(_) => {
                    remaining.set(remaining.get().saturating_sub(1));
                    if remaining.get() == 0 {
                        let _ = reject.call0(&JsValue::NULL);
                    }
                }
                _ => {}
            });
            if let Ok(socket) = socket {
                *slot.borrow_mut() = Some(socket);
                slots.push(slot);
            } else {
                failed.set(failed.get().saturating_sub(1));
                if failed.get() == 0 {
                    let _ = fail.call0(&JsValue::NULL);
                }
            }
        }
    });
    let result = promise::bounded_ms_for(done, ms, "signer-timeout", || {}, Some(signal)).await;
    for slot in slots {
        slot.borrow_mut().take();
    }
    result.map_err(|_| "signer-missing")?;
    candidate.borrow_mut().take().ok_or("signer-missing")
}
