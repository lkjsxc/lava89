//! Private wallet WebSockets never enter the timeline scheduler or its event store.
use super::socket::{Socket, SocketEvent};
use lava89_nips::{
    event::Event,
    nwc::{self, Capabilities, Connection, Method, Reply, Scheme},
};
use lava89_protocol::{RelayMessage, parse_relay_message};
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::JsValue;
use web_sys::AbortSignal;

type Slot = Rc<RefCell<Option<Socket>>>;
fn seconds() -> u64 {
    js_sys::Date::now() as u64 / 1000
}

async fn exchange<T: 'static>(
    relay: &str,
    frames: Vec<String>,
    ms: u32,
    signal: &AbortSignal,
    receive: impl FnMut(RelayMessage) -> Option<T> + 'static,
) -> Result<T, &'static str> {
    super::abort::check(Some(signal)).map_err(|_| "wallet-unavailable")?;
    let stored = Slot::default();
    let result = Rc::new(RefCell::new(None));
    let sent = Rc::new(Cell::new(false));
    let slot = stored.clone();
    let answer = result.clone();
    let written = sent.clone();
    let mut connect = Some((frames, relay.to_owned()));
    let mut receive = Some(receive);
    let work = js_sys::Promise::new(&mut |resolve, reject| {
        let (Some((frames, relay)), Some(mut receive)) = (connect.take(), receive.take()) else {
            return;
        };
        let hold = slot.clone();
        let answer = answer.clone();
        let written = written.clone();
        let resolve = resolve.clone();
        let fail = reject.clone();
        let socket = Socket::connect(&relay, move |event| match event {
            SocketEvent::Open => {
                let socket = hold.borrow();
                let Some(socket) = socket.as_ref() else {
                    return;
                };
                for (i, frame) in frames.iter().enumerate() {
                    if !socket.send(frame) {
                        let _ = fail.call0(&JsValue::NULL);
                        return;
                    }
                    if i == 1 {
                        written.set(true);
                    }
                }
            }
            SocketEvent::Message(text) if text.len() <= nwc::MAX_EVENT => {
                if let Ok(message) = parse_relay_message(&text, None)
                    && let Some(reply) = receive(message)
                {
                    *answer.borrow_mut() = Some(reply);
                    let _ = resolve.call0(&JsValue::NULL);
                }
            }
            SocketEvent::Closed(_) => {
                let _ = fail.call0(&JsValue::NULL);
            }
            _ => {}
        });
        match socket {
            Ok(socket) => *slot.borrow_mut() = Some(socket),
            Err(_) => {
                let _ = reject.call0(&JsValue::NULL);
            }
        }
    });
    let status =
        super::promise::bounded_ms_for(work, ms, "Wallet relay timeout", || {}, Some(signal)).await;
    stored.borrow_mut().take();
    let reply = result.borrow_mut().take();
    if let (Ok(_), Some(reply)) = (status, reply) {
        return Ok(reply);
    }
    Err(if sent.get() {
        "wallet-uncertain"
    } else {
        "wallet-unavailable"
    })
}

fn signed(raw: lava89_protocol::NostrEvent) -> Option<Event> {
    Event::parse(&serde_json::to_string(&raw).ok()?, nwc::MAX_EVENT).ok()
}
pub async fn discover(
    connection: &Connection,
    signal: &AbortSignal,
) -> Result<(usize, Capabilities), &'static str> {
    for (index, relay) in connection.relays.iter().enumerate() {
        let session = connection.clone();
        let req = json!(["REQ","wallet-info",{"kinds":[nwc::INFO],"authors":[connection.peer],"limit":4}]);
        let mut retained: Option<(u64, String, Capabilities)> = None;
        let result = exchange(
            relay,
            vec![req.to_string()],
            3_000,
            signal,
            move |message| match message {
                RelayMessage::Event {
                    subscription_id,
                    event,
                } if subscription_id == "wallet-info" => {
                    let event = signed(event)?;
                    let caps = session.capabilities(&event, seconds()).ok()?;
                    let at = event.data.created_at;
                    if retained.as_ref().is_none_or(|(previous, id, _)| {
                        at > *previous || (at == *previous && &event.id < id)
                    }) {
                        retained = Some((at, event.id, caps));
                    }
                    None
                }
                RelayMessage::Eose(id) if id == "wallet-info" => {
                    Some(retained.take().map(|(_, _, caps)| caps))
                }
                _ => None,
            },
        )
        .await;
        if let Ok(Some(caps)) = result {
            return Ok((index, caps));
        }
    }
    Err("wallet-unavailable")
}
pub async fn rpc(
    session: Connection,
    relay: &str,
    scheme: Scheme,
    method: Method,
    expires: u64,
    signal: &AbortSignal,
) -> Result<Reply, &'static str> {
    let now = seconds();
    if expires <= now {
        return Err("wallet-unavailable");
    }
    let timeout = expires.min(now + 25);
    let request = session
        .request(
            &method,
            scheme,
            now,
            timeout,
            &super::random_bytes()?,
            &super::random_bytes()?,
        )
        .map_err(|_| "rejected")?;
    let req = json!(["REQ","wallet-rpc",{"kinds":[nwc::RESPONSE],"authors":[session.peer],
        "#p":[request.data.pubkey],"#e":[request.id],"since":now.saturating_sub(60),"limit":4}]);
    let event = json!(["EVENT", request]);
    exchange(
        relay,
        [req, event].iter().map(Value::to_string).collect(),
        ((timeout - now) * 1000) as u32,
        signal,
        move |message| match message {
            RelayMessage::Event {
                subscription_id,
                event,
            } if subscription_id == "wallet-rpc" => session
                .response(&signed(event)?, &request, &method, scheme, seconds())
                .ok(),
            RelayMessage::Ok {
                event_id,
                accepted: false,
                ..
            } if event_id == request.id => Some(Reply::Refused),
            _ => None,
        },
    )
    .await
}
