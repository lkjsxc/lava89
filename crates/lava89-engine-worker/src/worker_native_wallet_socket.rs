//! Finite private wallet reads; ciphertext never enters the shared public store.
use super::*;
use crate::browser::{
    promise,
    socket::{Socket, SocketEvent},
};
use lava89_core::engine::native_wallet::MAX_EVENTS;
use lava89_protocol::{EventFramePolicy, NostrEvent, VerificationResult};
use serde_json::{Value, json};
use std::cell::Cell;
use web_sys::AbortSignal;

pub(super) async fn read(
    url: &str,
    account: &str,
    discover: bool,
    signal: &AbortSignal,
) -> (BTreeMap<String, NostrEvent>, bool) {
    let wire = if discover {
        json!(["REQ","wallet",{"authors":[account],"kinds":[10019],"limit":1}])
    } else {
        json!(["REQ","wallet",{"authors":[account],"kinds":[17375],"limit":1},
            {"authors":[account],"kinds":[7375,7376],"limit":MAX_EVENTS},
            {"authors":[account],"kinds":[5],"#k":["7375"],"limit":MAX_EVENTS}])
    }
    .to_string();
    filtered(url, account, wire, MAX_EVENTS, discover, false, signal).await
}
pub(super) async fn incoming(
    url: &str,
    account: &str,
    mints: &[String],
    signal: &AbortSignal,
) -> (BTreeMap<String, NostrEvent>, bool) {
    let wire = json!(["REQ","wallet",{"#p":[account],"#u":mints,"kinds":[9321],"limit":lava89_core::engine::native_wallet::MAX_INCOMING}]).to_string();
    filtered(
        url,
        account,
        wire,
        lava89_core::engine::native_wallet::MAX_INCOMING,
        false,
        true,
        signal,
    )
    .await
}
pub(super) async fn sent(url: &str, recipient: &str, id: &str, signal: &AbortSignal) -> bool {
    let wire =
        json!(["REQ","wallet",{"ids":[id],"kinds":[9321],"#p":[recipient],"limit":2}]).to_string();
    let (found, complete) = filtered(url, recipient, wire, 2, false, true, signal).await;
    complete && found.contains_key(id)
}
async fn filtered(
    url: &str,
    account: &str,
    wire: String,
    limit: usize,
    discover: bool,
    incoming: bool,
    signal: &AbortSignal,
) -> (BTreeMap<String, NostrEvent>, bool) {
    let socket = Rc::new(RefCell::new(None::<Socket>));
    let events = Rc::new(RefCell::new(BTreeMap::new()));
    let complete = Rc::new(Cell::new(false));
    let work = js_sys::Promise::new(&mut |resolve, reject| {
        let slot = Rc::downgrade(&socket);
        let events = events.clone();
        let complete = complete.clone();
        let signal = signal.clone();
        let account = account.to_owned();
        let wire = wire.clone();
        let fail = reject.clone();
        let frames = Cell::new(0usize);
        let bytes = Cell::new(0usize);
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
            let finish = |ok: bool| {
                if done.replace(true) {
                    return;
                }
                socket.send("[\"CLOSE\",\"wallet\"]");
                complete.set(ok);
                let _ = resolve.call0(&JsValue::NULL);
            };
            match message {
                SocketEvent::Open => {
                    if !socket.send(&wire) {
                        finish(false);
                    }
                }
                SocketEvent::Closed(_) => finish(false),
                SocketEvent::Message(text) => {
                    frames.set(frames.get() + 1);
                    bytes.set(bytes.get().saturating_add(text.len()));
                    if frames.get() > limit + 8
                        || bytes.get() > 8 * 1024 * 1024
                        || text.len() > 128 * 1024
                    {
                        finish(false);
                        return;
                    }
                    let Ok(frame) = serde_json::from_str::<Value>(&text) else {
                        return;
                    };
                    if frame[1].as_str() != Some("wallet") {
                        return;
                    }
                    match frame[0].as_str() {
                        Some("EOSE") => finish(events.borrow().len() < limit),
                        Some("CLOSED") => finish(false),
                        Some("EVENT") => {
                            let policy = EventFramePolicy {
                                max_event_content_bytes: 96 * 1024,
                                max_event_tags: 512,
                                max_tag_fields: 16,
                                max_tag_field_bytes: 2048,
                            };
                            let Ok(event) =
                                lava89_protocol::parse_nostr_event_value(&frame[2], Some(&policy))
                            else {
                                return;
                            };
                            if (incoming
                                && (event.kind != 9321
                                    || !event.tags.iter().any(|t| {
                                        t.first().is_some_and(|k| k == "p")
                                            && t.get(1) == Some(&account)
                                    })))
                                || (!incoming
                                    && (event.pubkey != account
                                        || (discover && event.kind != 10019)
                                        || (!discover
                                            && !matches!(event.kind, 5 | 17375 | 7375 | 7376))))
                                || !matches!(
                                    lava89_protocol::verify_event(&event),
                                    VerificationResult::Ok(_)
                                )
                            {
                                return;
                            }
                            if events.borrow().len() >= limit {
                                finish(false);
                                return;
                            }
                            events.borrow_mut().insert(event.id.clone(), event);
                        }
                        _ => {}
                    }
                }
            }
        }) {
            Ok(connection) => *socket.borrow_mut() = Some(connection),
            Err(_) => {
                let _ = fail.call0(&JsValue::NULL);
            }
        }
    });
    let _ = promise::bounded_ms_for(work, 5000, "wallet-timeout", || {}, Some(signal)).await;
    socket.borrow_mut().take();
    let events = std::mem::take(&mut *events.borrow_mut());
    (events, complete.get() && !signal.aborted())
}
