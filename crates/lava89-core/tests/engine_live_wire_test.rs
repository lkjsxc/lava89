#![allow(clippy::unwrap_used, clippy::expect_used)]
//! NIP-53 wire edges: the relay filters `live` and `stream` ask for, and chat drafts.
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
use common::{event, key, tag};
use engine_review_support::{accept, output};
use lava89_core::engine::{Engine, wire};
use serde_json::{Value, json};

const NOW: u64 = 10_000_000;
const SEC: u64 = NOW / 1000;

fn address(author: u8, d: &str) -> String {
    format!("30311:{}:{d}", key(author).public_key())
}
fn open(e: &mut Engine, query: Value) {
    let mut s = wire::Session::default();
    accept(&mut s, e, json!({"t":"open","sub":"l","query":query}), NOW);
    accept(
        &mut s,
        e,
        json!({"t":"window","sub":"l","anchor":"top","before":0,"after":100}),
        NOW,
    );
    for step in 0..5 {
        e.tick(NOW + 1 + step);
        let _ = output(&mut s, e);
    }
}

fn requests(query: Value) -> Vec<Value> {
    let mut e = Engine::new();
    e.network
        .configure(vec![engine_review_support::RELAY.into()], NOW - 1000);
    open(&mut e, query);
    e.network.connected(engine_review_support::RELAY, NOW + 100);
    for t in 0..20 {
        e.tick(NOW + 200 + t * 500);
    }
    engine_review_support::frames(&mut e)
        .into_iter()
        .filter(|f| f[0] == "REQ")
        .flat_map(|f| f.as_array().unwrap()[2..].to_vec())
        .collect()
}

#[test]
fn relays_are_asked_for_activities_and_one_stream_chat() {
    let dir = requests(json!({"source":"live"}));
    assert!(
        dir.iter()
            .any(|f| f["kinds"] == json!([30311]) && f["limit"] == 200),
        "{dir:?}"
    );
    let room = address(1, "room");
    let stream = requests(json!({"source":"stream","id":room}));
    assert!(
        stream
            .iter()
            .any(|f| f["kinds"] == json!([1311]) && f["#a"] == json!([room])),
        "{stream:?}"
    );
    assert!(
        stream
            .iter()
            .any(|f| f["kinds"] == json!([30311]) && f["#d"] == json!(["room"])),
        "{stream:?}"
    );
}

/// The unsigned event the engine hands to the signer for a draft, if any.
fn signing(e: &mut Engine, draft: Value) -> Option<Value> {
    let mut s = wire::Session::default();
    let author = key(2).public_key();
    let act = json!({"t":"act","req":"p","action":{"a":"publish","as":author,"what":{"k":"note","draft":draft}}});
    for input in s.input(serde_json::from_value(act).unwrap(), e).ok()? {
        e.input(input, NOW);
    }
    output(&mut s, e)
        .iter()
        .find(|f| f["t"] == "sign")
        .map(|f| serde_json::from_str(f["event"].as_str().unwrap()).unwrap())
}

#[test]
fn chat_drafts_publish_kind_1311_pointing_at_the_stream() {
    let mut e = Engine::new();
    let room = address(1, "room");
    e.store.insert(
        event(
            1,
            30311,
            vec![tag(&["d", "room"]), tag(&["status", "live"])],
            "",
            SEC - 30,
        ),
        Some("wss://seen.test"),
    );
    let signed = signing(&mut e, json!({"text":"hello","live":room})).expect("sign request");
    assert_eq!(signed["kind"], 1311);
    assert_eq!(signed["content"], "hello");
    assert!(
        signed["tags"]
            .as_array()
            .unwrap()
            .contains(&json!(["a", room, "wss://seen.test", "root"])),
        "{signed}"
    );
    assert!(signing(&mut e, json!({"text":"x","live":"30023:x:y"})).is_none());
    assert!(
        signing(
            &mut e,
            json!({"text":"x","live":room,"replyTo":"0".repeat(64)})
        )
        .is_none()
    );
}
