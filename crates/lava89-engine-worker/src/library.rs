//! Dedicated browser host for direct library calls. The core owns relay and cache policy.
use crate::browser::{
    idb,
    socket::{Socket, SocketEvent},
};
use lava89_core::engine::network::{Effect, library::LibraryNetwork};
use serde_json::{Value, json};
use std::{cell::RefCell, collections::BTreeMap, rc::Rc};
use wasm_bindgen::prelude::*;
use web_sys::{AbortController, IdbDatabase};

struct Host {
    core: LibraryNetwork,
    sockets: BTreeMap<String, (u64, Socket)>,
    next_socket: u64,
    emit: js_sys::Function,
    db: Option<IdbDatabase>,
    saved: u64,
    last_timer_turn: u64,
    stopped: bool,
}
fn now() -> u64 {
    js_sys::Date::now() as u64
}
impl Host {
    fn emit(&self, value: Value) {
        let serializer = serde_wasm_bindgen::Serializer::json_compatible();
        if let Ok(value) = serde::Serialize::serialize(&value, &serializer) {
            let _ = self.emit.call1(&JsValue::NULL, &value);
        }
    }
    fn stop(&mut self) {
        self.stopped = true;
        self.sockets.clear();
        if let Some(db) = self.db.take() {
            db.close();
        }
    }
}
fn pump(host: &Rc<RefCell<Host>>) {
    let mut h = host.borrow_mut();
    if h.stopped {
        return;
    }
    // Effects can enqueue another effect; the next scheduler turn handles that.
    for effect in h.core.effects() {
        match effect {
            Effect::Inspect(_) => {} // No NIP-11 HTTP or other app services.
            Effect::Disconnect(url) => {
                h.sockets.remove(&url);
            }
            Effect::Send(url, text) => {
                let sent = h.sockets.get(&url).is_some_and(|s| s.1.send(&text));
                h.core.frame_sent(&url, &text, sent);
            }
            Effect::Connect(url) => {
                h.next_socket += 1;
                let epoch = h.next_socket;
                let weak = Rc::downgrade(host);
                let relay = url.clone();
                let socket = Socket::connect(&url, move |event| {
                    let weak = weak.clone();
                    let relay = relay.clone();
                    // Leave the native callback before dropping a socket and its handlers.
                    wasm_bindgen_futures::spawn_local(async move {
                        let Some(host) = weak.upgrade() else {
                            return;
                        };
                        {
                            let mut h = host.borrow_mut();
                            if h.stopped || h.sockets.get(&relay).is_none_or(|s| s.0 != epoch) {
                                return;
                            }
                            match event {
                                SocketEvent::Open => h.core.connected(&relay, now()),
                                SocketEvent::Message(text) => h.core.message(&relay, &text, now()),
                                SocketEvent::Closed(_) => h.core.disconnected(&relay, now()),
                            }
                        }
                        pump(&host);
                    });
                });
                match socket {
                    Ok(socket) => {
                        h.sockets.insert(url, (epoch, socket));
                    }
                    Err(_) => h.core.disconnected(&url, now()),
                }
            }
        }
    }
    for message in h.core.output() {
        h.emit(message);
    }
}

#[wasm_bindgen]
pub struct LibraryHandle {
    host: Rc<RefCell<Host>>,
}
#[wasm_bindgen]
impl LibraryHandle {
    pub fn post(&self, input: JsValue) -> Result<(), JsValue> {
        let msg: Value = serde_wasm_bindgen::from_value(input)
            .map_err(|_| JsValue::from_str("invalid-command"))?;
        let req = msg["req"].as_str().unwrap_or("");
        let sub = msg["sub"].as_str().unwrap_or("");
        {
            let mut h = self.host.borrow_mut();
            if h.stopped {
                return Err("closed".into());
            }
            let result = match msg["t"].as_str() {
                Some("relays") => serde_json::from_value(msg["relays"].clone())
                    .map_err(|_| "invalid-relays")
                    .and_then(|urls| h.core.configure(urls, now())),
                Some("auth-init") => h
                    .core
                    .enable_auth(msg["pubkey"].as_str().unwrap_or(""), now()),
                Some("auth-reply" | "auth-declined") => {
                    if let (Some(relay), Some(token)) = (
                        msg["relay"].as_str(),
                        msg["token"].as_str().and_then(|s| s.parse().ok()),
                    ) {
                        let event = (msg["t"] == "auth-reply").then_some(&msg["event"]);
                        h.core.auth_reply(relay, token, event, now());
                    }
                    Ok(())
                }
                Some("query") => serde_json::from_value(msg["filters"].clone())
                    .map_err(|_| "invalid-filter")
                    .and_then(|filters| h.core.query(sub.into(), filters, now())),
                Some("subscribe") => serde_json::from_value(msg["filters"].clone())
                    .map_err(|_| "invalid-filter")
                    .and_then(|filters| h.core.subscribe(sub.into(), filters, now())),
                Some("unsubscribe") => {
                    h.core.unsubscribe(sub, now());
                    Ok(())
                }
                Some("publish") => {
                    let timeout = msg["timeout"].as_u64().unwrap_or(10_000);
                    h.core
                        .publish(req.into(), msg["event"].clone(), timeout, now())
                }
                _ => Err("invalid-command"),
            };
            if let Err(code) = result {
                h.emit(json!({"t":"error","req":req,"sub":sub,"message":code}));
            } else if msg["t"] == "subscribe" || msg["t"] == "query" {
                h.emit(json!({"t":"subscribed","sub":sub,"relays":h.core.relay_urls()}));
            } else if msg["t"] == "relays" {
                h.emit(json!({"t":"configured","req":req,"relays":h.core.relay_urls()}));
            }
        }
        pump(&self.host);
        Ok(())
    }
    pub fn tick(&self) {
        let mut h = self.host.borrow_mut();
        if h.stopped {
            return;
        }
        let at = now();
        let previous = std::mem::replace(&mut h.last_timer_turn, at);
        h.core.timer_tick(at, previous);
        drop(h);
        pump(&self.host);
    }
    pub async fn persist(&self) -> Result<(), JsValue> {
        let (db, revision, snapshot) = {
            let h = self.host.borrow();
            let rev = h.core.revision();
            let Some(db) = h.db.clone().filter(|_| rev != h.saved) else {
                return Ok(());
            };
            (db, rev, h.core.snapshot())
        };
        idb::kv_put(&db, "library-events", &snapshot)
            .await
            .map_err(|e| JsValue::from_str(&e))?;
        self.host.borrow_mut().saved = revision;
        Ok(())
    }
    pub fn quiesce(&self) {
        let mut h = self.host.borrow_mut();
        h.stopped = true;
        h.sockets.clear();
    }
    pub fn stop(&self) {
        self.host.borrow_mut().stop();
    }
}
impl Drop for LibraryHandle {
    fn drop(&mut self) {
        self.host.borrow_mut().stop();
    }
}

#[wasm_bindgen]
pub async fn start_library(
    storage: Option<String>,
    emit: js_sys::Function,
    budgets: JsValue,
) -> Result<LibraryHandle, JsValue> {
    let budgets = serde_wasm_bindgen::from_value(budgets)
        .map_err(|_| JsValue::from_str("invalid-budgets"))?;
    let mut core = LibraryNetwork::with_budgets(budgets).map_err(JsValue::from_str)?;
    let db = if let Some(name) = storage {
        let abort = AbortController::new()?;
        let db = idb::open_named(&format!("lava89lib:{name}"), &abort.signal())
            .await
            .map_err(|e| JsValue::from_str(&e))?;
        if let Some(raw) = idb::kv_get(&db, "library-events")
            .await
            .map_err(|e| JsValue::from_str(&e))?
        {
            core.restore(&raw);
        }
        Some(db)
    } else {
        None
    };
    let saved = core.revision();
    Ok(LibraryHandle {
        host: Rc::new(RefCell::new(Host {
            core,
            sockets: BTreeMap::new(),
            next_socket: 0,
            emit,
            db,
            saved,
            last_timer_turn: now(),
            stopped: false,
        })),
    })
}
