#![allow(clippy::unwrap_used)]
use super::*;
use crate::engine::{wire, zaps};
use lava89_nips::{event::UnsignedEvent, keys::SecretKey};
use lava89_protocol::{AddressPointer, NostrEvent, encode_naddr};
use serde_json::{Value, json};

mod http;
mod lifetime;
mod reference;

fn signer(n: u8) -> SecretKey {
    SecretKey::from_bytes([n; 32]).unwrap()
}

fn key(n: u8) -> String {
    signer(n).public_key()
}

fn event(n: u8, kind: u16, at: u64, tags: Vec<Vec<String>>, body: &str) -> NostrEvent {
    let e = UnsignedEvent::new(key(n), at, kind, tags, body)
        .sign(&signer(n), &[n; 32])
        .unwrap();
    serde_json::from_value(serde_json::to_value(e).unwrap()).unwrap()
}

fn tag(name: &str, value: &str) -> Vec<String> {
    vec![name.into(), value.into()]
}

fn start(req: &str, target: Value, mode: &str) -> Start {
    let wire::Input::CheckStart(start) = serde_json::from_value(json!({
        "t":"check.start","req":req,"query":{"mode":mode,"target":target}
    }))
    .unwrap() else {
        unreachable!("wrong input")
    };
    start
}

fn wire_state(reply: Reply) -> Value {
    let value = serde_json::to_value(wire::Output::CheckState(reply)).unwrap();
    assert_eq!(value["t"], "check.state");
    value["state"].clone()
}

fn local(engine: &Engine, viewer: u8, target: Value, mode: &str) -> Value {
    let (reply, effect) = Checks::default()
        .start(
            1,
            start("local", target, mode),
            Some(&key(viewer)),
            engine,
            100_000,
        )
        .unwrap();
    assert!(effect.is_none());
    let state = wire_state(reply);
    assert_eq!(state["terminal"], true);
    assert_eq!(state["sequence"], 1);
    state["outcome"].clone()
}

fn cached(engine: &Engine, target: Value) -> Value {
    local(engine, 1, target, "cache-only")
}

fn article() -> Value {
    let address = AddressPointer {
        kind: 30023,
        pubkey: key(2),
        identifier: "a:b".into(),
        relays: None,
    };
    json!({"k":"reference","value": encode_naddr(&address).unwrap()})
}

fn name() -> Value {
    json!({"k":"nip05","name":"alice@example.test","expectedPubkey":key(2)})
}

fn lightning() -> Value {
    json!({"k":"lightningAddress","address":"alice@example.test"})
}

fn pending(
    jobs: &mut Checks,
    engine: &Engine,
    port: u64,
    req: &str,
    target: Value,
    now: u64,
) -> Fetch {
    let (reply, effect) = jobs
        .start(
            port,
            start(req, target, "resolve-https"),
            Some(&key(1)),
            engine,
            now,
        )
        .unwrap();
    let state = wire_state(reply);
    assert_eq!(state["outcome"]["k"], "pending");
    assert_eq!(state["terminal"], false);
    assert_eq!(state["sequence"], 1);
    effect.unwrap()
}
