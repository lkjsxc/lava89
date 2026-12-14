//! Short-lived, owned connections. Never join the normal event-store stream.
use super::*;
use crate::browser::{promise, socket::SocketEvent};
use lava89_core::engine::sync;
use lava89_protocol::{EventFramePolicy, NostrEvent};
use serde_json::{Value, json};
use std::cell::Cell;
use web_sys::AbortSignal;

pub(super) enum Exchange {
    Read { account: String, tags: Vec<String> },
    Write(NostrEvent),
}

pub(super) struct Answer {
    pub events: BTreeMap<String, NostrEvent>,
    pub complete: bool,
}

pub(super) async fn exchange(
    url: &str,
    mode: Exchange,
    signal: &AbortSignal,
) -> Result<Answer, &'static str> {
    if signal.aborted() {
        return Err("cancelled");
    }
    let read = matches!(mode, Exchange::Read { .. });
    let wire = match &mode {
        Exchange::Read { account, tags } => json!(["REQ", "lava89-sync", {"authors":[account], "kinds":[sync::KIND], "#d":tags, "limit":tags.len()*4}]),
        Exchange::Write(event) => json!(["EVENT", event]),
    }.to_string();
    let socket = Rc::new(RefCell::new(None::<Socket>));
    let events = Rc::new(RefCell::new(BTreeMap::new()));
    let mut mode = Some(mode);
    let work = js_sys::Promise::new(&mut |resolve, reject| {
        let slot = Rc::downgrade(&socket);
        let events = events.clone();
        let resolve = resolve.clone();
        let fail = reject.clone();
        let reject = reject.clone();
        let Some(mode) = mode.take() else {
            let _ = fail.call1(&JsValue::NULL, &"offline".into());
            return;
        };
        let wire = wire.clone();
        let signal = signal.clone();
        let done = Cell::new(false);
        let frames = Cell::new(0usize);
        let connected = Socket::connect(url, move |message| {
            if done.get() || signal.aborted() {
                return;
            }
            let Some(slot) = slot.upgrade() else {
                return;
            };
            let borrowed = slot.borrow();
            let Some(socket) = borrowed.as_ref() else {
                return;
            };
            let finish = |ok: bool| {
                if done.replace(true) {
                    return;
                }
                if matches!(mode, Exchange::Read { .. }) {
                    socket.send("[\"CLOSE\",\"lava89-sync\"]");
                }
                if ok {
                    let _ = resolve.call0(&JsValue::NULL);
                } else {
                    let _ = reject.call1(&JsValue::NULL, &"relay-refused".into());
                }
            };
            match message {
                SocketEvent::Open => {
                    if !socket.send(&wire) {
                        finish(false);
                    }
                }
                SocketEvent::Closed(_) => finish(false),
                SocketEvent::Message(text) => {
                    if text.len() > 48 * 1024 || frames.get() > sync::MAX_TAGS * 4 {
                        finish(false);
                        return;
                    }
                    frames.set(frames.get() + 1);
                    let Ok(frame) = serde_json::from_str::<Value>(&text) else {
                        return;
                    };
                    let Some(parts) = frame.as_array() else {
                        return;
                    };
                    match &mode {
                        Exchange::Read { account, tags }
                            if parts.get(1).and_then(Value::as_str) == Some("lava89-sync") =>
                        {
                            match parts.first().and_then(Value::as_str) {
                                Some("EOSE") => finish(true),
                                Some("CLOSED") => finish(false),
                                Some("EVENT") => {
                                    let policy = EventFramePolicy {
                                        max_event_content_bytes: sync::CAP,
                                        max_event_tags: 8,
                                        max_tag_fields: 4,
                                        max_tag_field_bytes: 128,
                                    };
                                    if let Some(value) = parts.get(2)
                                        && let Ok(event) = lava89_protocol::parse_nostr_event_value(
                                            value,
                                            Some(&policy),
                                        )
                                    {
                                        sync::newest(
                                            &mut events.borrow_mut(),
                                            event,
                                            account,
                                            tags,
                                        );
                                    }
                                }
                                _ => {}
                            }
                        }
                        Exchange::Write(event)
                            if parts.first().and_then(Value::as_str) == Some("OK")
                                && parts.get(1).and_then(Value::as_str) == Some(&event.id) =>
                        {
                            finish(parts.get(2).and_then(Value::as_bool) == Some(true))
                        }
                        _ => {}
                    }
                }
            }
        });
        match connected {
            Ok(connection) => *socket.borrow_mut() = Some(connection),
            Err(_) => {
                let _ = fail.call1(&JsValue::NULL, &"offline".into());
            }
        }
    });
    let result = promise::bounded_ms_for(work, 5_000, "sync-timeout", || {}, Some(signal)).await;
    let connection = socket.borrow_mut().take();
    let events = std::mem::take(&mut *events.borrow_mut());
    let complete = match result {
        Ok(_) => true,
        Err(_) if signal.aborted() => return Err("cancelled"),
        // CLOSED, frame limits and socket close can all arrive after a
        // verified newer event. Preserve that floor even without EOSE.
        Err(error) if read && !events.is_empty() => {
            if error.as_string().as_deref() == Some("sync-timeout")
                && let Some(socket) = connection
            {
                socket.send("[\"CLOSE\",\"lava89-sync\"]");
            }
            false
        }
        Err(_) => return Err("offline"),
    };
    Ok(Answer { events, complete })
}
