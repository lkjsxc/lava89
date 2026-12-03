//! Bounded publish ACK; a positive ACK alone never establishes discovery.
use super::*;
use crate::browser::{
    promise,
    socket::{Socket, SocketEvent},
};
use lava89_protocol::NostrEvent;
use std::cell::Cell;

pub(super) async fn publish(url: &str, event: &NostrEvent, signal: &AbortSignal) -> bool {
    let wire = json!(["EVENT", event]).to_string();
    let socket = Rc::new(RefCell::new(None::<Socket>));
    let accepted = Rc::new(Cell::new(false));
    let work = js_sys::Promise::new(&mut |resolve, reject| {
        let slot = Rc::downgrade(&socket);
        let accepted = accepted.clone();
        let signal = signal.clone();
        let id = event.id.clone();
        let wire = wire.clone();
        let done = Cell::new(false);
        match Socket::connect(url, move |message| {
            if signal.aborted() || done.get() {
                return;
            }
            let Some(slot) = slot.upgrade() else { return };
            let borrowed = slot.borrow();
            let Some(socket) = borrowed.as_ref() else {
                return;
            };
            let finish = |ok| {
                if !done.replace(true) {
                    accepted.set(ok);
                    let _ = resolve.call0(&JsValue::NULL);
                }
            };
            match message {
                SocketEvent::Open => {
                    if !socket.send(&wire) {
                        finish(false);
                    }
                }
                SocketEvent::Closed(_) => finish(false),
                SocketEvent::Message(raw) if raw.len() <= 8192 => {
                    if let Ok(frame) = serde_json::from_str::<Value>(&raw) {
                        if frame[0] == "OK" && frame[1] == id {
                            finish(frame[2] == true);
                        }
                        if frame[0] == "AUTH" {
                            finish(false);
                        }
                    }
                }
                _ => finish(false),
            }
        }) {
            Ok(connection) => *socket.borrow_mut() = Some(connection),
            Err(_) => {
                let _ = reject.call0(&JsValue::NULL);
            }
        }
    });
    let _ =
        promise::bounded_ms_for(work, 5000, "wallet-publish-timeout", || {}, Some(signal)).await;
    socket.borrow_mut().take();
    accepted.get() && !signal.aborted()
}
