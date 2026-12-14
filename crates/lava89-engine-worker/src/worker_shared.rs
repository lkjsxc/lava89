//! Same engine host with namespaced MessagePorts for one engine per origin.
use super::*;
use lava89_core::engine::wire::Output as WireOutput;
use lava89_core::engine::{clients::Clients, wire::Session};
use serde::Serialize;
pub(super) struct Peer {
    port: web_sys::MessagePort,
    _handler: Closure<dyn FnMut(web_sys::MessageEvent)>,
}
pub(super) enum Sink {
    Closed,
    Dedicated(web_sys::DedicatedWorkerGlobalScope),
    Shared {
        clients: Clients,
        peers: BTreeMap<u64, Peer>,
    },
}
impl Sink {
    pub(super) fn post(
        &self,
        out: &Output,
        engine: &Engine,
        sessions: &BTreeMap<u64, RefCell<Session>>,
    ) {
        match self {
            Self::Closed => {}
            Self::Dedicated(scope) => {
                if let Some(session) = sessions.get(&0) {
                    for out in session.borrow_mut().output(out.clone(), engine) {
                        send(scope.as_ref(), &out);
                    }
                }
            }
            Self::Shared { clients, peers } => {
                for (id, out) in clients.output(out.clone()) {
                    if let (Some(peer), Some(session)) = (peers.get(&id), sessions.get(&id)) {
                        for out in session.borrow_mut().output(out, engine) {
                            send(peer.port.as_ref(), &out);
                        }
                    }
                }
            }
        }
    }
    pub(super) fn direct(&self, id: u64, out: &WireOutput) {
        match self {
            Self::Closed => {}
            Self::Dedicated(scope) => send(scope.as_ref(), out),
            Self::Shared { peers, .. } => {
                if let Some(peer) = peers.get(&id) {
                    send(peer.port.as_ref(), out);
                }
            }
        }
    }
    pub(super) fn close(&mut self) {
        match self {
            Self::Closed => {}
            Self::Dedicated(scope) => scope.set_onmessage(None),
            Self::Shared { peers, .. } => {
                for peer in peers.values() {
                    peer.port.set_onmessage(None);
                    peer.port.close();
                }
                peers.clear();
            }
        }
        *self = Self::Closed;
    }
}
#[wasm_bindgen]
pub struct SharedWorkerHandle {
    host: Rc<RefCell<Host>>,
    scope: web_sys::SharedWorkerGlobalScope,
    _connect: Closure<dyn FnMut(web_sys::MessageEvent)>,
}
#[wasm_bindgen]
pub fn start_shared(restart: Option<js_sys::Function>) -> Result<SharedWorkerHandle, JsValue> {
    super::panic_report::report_panics();
    let scope = js_sys::global().dyn_into::<web_sys::SharedWorkerGlobalScope>()?;
    let host = Rc::new(RefCell::new(Host::new(Sink::Shared {
        clients: Clients::default(),
        peers: BTreeMap::new(),
    })));
    host.borrow_mut().note_outbox.restart = restart;
    let weak = Rc::downgrade(&host);
    let connect = Closure::new(move |event: web_sys::MessageEvent| {
        if let Some(host) = weak.upgrade() {
            let ports = event.ports();
            for value in ports.iter() {
                if let Ok(port) = value.dyn_into::<web_sys::MessagePort>() {
                    attach(&host, port);
                }
            }
        }
    });
    scope.set_onconnect(Some(connect.as_ref().unchecked_ref()));
    scheduler::start(&host);
    load(&host);
    Ok(SharedWorkerHandle {
        host,
        scope,
        _connect: connect,
    })
}
fn attach(host: &Rc<RefCell<Host>>, port: web_sys::MessagePort) {
    let id = {
        let mut h = host.borrow_mut();
        let Sink::Shared { clients, .. } = &mut h.scope else {
            port.close();
            return;
        };
        clients.connect(now())
    };
    let Some(id) = id else {
        send(port.as_ref(), &WireOutput::Reconnect);
        port.close();
        return;
    };
    let weak = Rc::downgrade(host);
    let handler = Closure::new(move |event: web_sys::MessageEvent| {
        if let Some(host) = weak.upgrade() {
            #[cfg(feature = "harness")]
            if js_sys::Reflect::get(&event.data(), &"t".into())
                .ok()
                .and_then(|v| v.as_string())
                .as_deref()
                == Some("test.relays")
            {
                if let Ok(value) = js_sys::Reflect::get(&event.data(), &"relays".into())
                    && let Ok(relays) = serde_wasm_bindgen::from_value::<Vec<String>>(value)
                {
                    let mut h = host.borrow_mut();
                    let at = h.time();
                    h.engine.input(Input::Configure { relays }, at);
                }
                pump(&host);
                return;
            }
            host.borrow_mut().receive_value(id, event.data());
            pump(&host);
        }
    });
    port.set_onmessage(Some(handler.as_ref().unchecked_ref()));
    port.start();
    let session = RefCell::new(Session::shared(id));
    host.borrow_mut().sessions.insert(id, session);
    if let Sink::Shared { peers, .. } = &mut host.borrow_mut().scope {
        peers.insert(
            id,
            Peer {
                port,
                _handler: handler,
            },
        );
    }
    account_boot::ready(&mut host.borrow_mut(), id, true);
}
#[path = "worker_avatar_sink.rs"]
mod avatar_sink;
#[path = "worker_shared_handle.rs"]
mod handle;
fn send(target: &JsValue, out: &WireOutput) {
    if let Ok(value) = out.serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        && let Ok(post) = js_sys::Reflect::get(target, &"postMessage".into())
        && let Some(post) = post.dyn_ref::<js_sys::Function>()
    {
        let _ = post.call1(target, &value);
    }
}
pub(super) fn expire(host: &Rc<RefCell<Host>>) {
    let mut h = host.borrow_mut();
    let now = h.time();
    let expired = if let Sink::Shared { clients, .. } = &mut h.scope {
        clients.expire(now)
    } else {
        vec![]
    };
    for id in expired {
        direct_messages::editors::expire(&mut h, id);
        detach(&mut h, id);
    }
}
pub(super) fn detach(h: &mut Host, id: u64) {
    note_outbox::detach(h, id);
    h.checks.detach(id);
    h.engine.detach_follow_care(id);
    h.trending.detach(id);
    if action_windows::defer_detach(h, id) {
        return;
    }
    h.napplets.cancel_client(Some(id));
    h.record_sync.cancel_client(Some(id));
    h.native_wallet.cancel_client(Some(id));
    account_store::detach(h, id);
    storage::detach(h, id);
    avatars::detach(h, id);
    zaps::detach(h, id);
    wallets::detach(h, id);
    push::cancel(h, Some(id));
    direct_messages::editors::detach(h, id);
    uploads::control::detach(h, id);
    let now = h.time();
    h.engine.detach_client_info(id, now);
    h.engine.close_emoji_history(id, None, now);
    h.engine.close_activity(id, None, now);
    if let Sink::Shared { clients, peers } = &mut h.scope {
        let inputs = clients.disconnect(id);
        if let Some(peer) = peers.remove(&id) {
            send(peer.port.as_ref(), &WireOutput::Reconnect);
            peer.port.set_onmessage(None);
            peer.port.close();
        }
        for input in inputs {
            h.engine.input(input, now);
        }
    }
    h.sessions.remove(&id);
    bunker::sync(h);
    direct_messages::sync(h);
    h.discovery.retain(|(client, _), _| *client != id);
}
#[path = "worker_broker.rs"]
mod broker;
pub use broker::start_port_host;
