#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]
//! Shared fixtures for the NIP-53 review regressions: activities, chat, a read session and a
//! signing round trip through the wire, so every test exercises the path the interface uses.
#[path = "../engine_zaps/common/mod.rs"]
pub mod common;
#[path = "../engine_review_support/mod.rs"]
pub mod review;
pub use common::{event, key, tag};
use lava89_core::engine::{Engine, wire};
use lava89_nips::event::UnsignedEvent;
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

pub const NOW: u64 = 10_000_000;
pub const SEC: u64 = NOW / 1000;

pub fn activity(author: u8, d: &str, status: &str, at: u64, extra: &[Vec<String>]) -> NostrEvent {
    let mut tags = vec![tag(&["d", d]), tag(&["title", d]), tag(&["status", status])];
    tags.extend(extra.iter().cloned());
    event(author, 30311, tags, "", at)
}
pub fn address(author: u8, d: &str) -> String {
    format!("30311:{}:{d}", key(author).public_key())
}
pub fn chat(author: u8, room: &str, text: &str, at: u64) -> NostrEvent {
    event(author, 1311, vec![tag(&["a", room, "", "root"])], text, at)
}
pub fn mutes(reader: u8, people: &[u8]) -> NostrEvent {
    let tags = people
        .iter()
        .map(|p| tag(&["p", &key(*p).public_key()]))
        .collect();
    event(reader, 10000, tags, "", 11)
}
/// The last full row list a query projects, after the engine settles.
pub fn rows(e: &mut Engine, query: Value) -> Vec<Value> {
    e.store.advance_clock(SEC);
    let mut s = wire::Session::default();
    review::accept(&mut s, e, json!({"t":"open","sub":"l","query":query}), NOW);
    review::accept(
        &mut s,
        e,
        json!({"t":"window","sub":"l","anchor":"top","before":0,"after":100}),
        NOW,
    );
    let mut rows = vec![];
    for step in 0..10 {
        e.tick(NOW + 1 + step);
        for out in review::output(&mut s, e) {
            if out["t"] == "rows" {
                rows = out["rows"].as_array().cloned().unwrap_or_default();
            }
        }
    }
    rows
}
pub fn chat_ids(rows: &[Value]) -> Vec<String> {
    rows.iter()
        .filter(|r| r["kind"] == "live-chat")
        .map(|r| r["id"].as_str().unwrap().to_owned())
        .collect()
}
/// Asks to publish a chat draft as `author`; the unsigned event the signer would get, if any.
pub fn ask(
    s: &mut wire::Session,
    e: &mut Engine,
    author: u8,
    room: &str,
    text: &str,
) -> Option<Value> {
    let act = json!({"t":"act","req":"say","action":{"a":"publish","as":key(author).public_key(),
        "what":{"k":"note","draft":{"text":text,"live":room}}}});
    for input in s.input(serde_json::from_value(act).unwrap(), e).ok()? {
        e.input(input, NOW);
    }
    review::output(s, e)
        .iter()
        .find(|f| f["t"] == "sign")
        .map(|f| serde_json::from_str(f["event"].as_str().unwrap()).unwrap())
}
/// Signs what `ask` returned as `author` and hands it back to the engine.
pub fn sign(
    s: &mut wire::Session,
    e: &mut Engine,
    author: u8,
    unsigned: &Value,
    now: u64,
) -> NostrEvent {
    let tags: Vec<Vec<String>> = serde_json::from_value(unsigned["tags"].clone()).unwrap();
    let signed = common::raw(
        &UnsignedEvent::new(
            key(author).public_key(),
            unsigned["created_at"].as_u64().unwrap(),
            1311,
            tags,
            unsigned["content"].as_str().unwrap(),
        )
        .sign(&key(author), &[author; 32])
        .unwrap(),
    );
    let reply = json!({"t":"signed","req":"say","event":serde_json::to_string(&signed).unwrap()});
    for input in s.input(serde_json::from_value(reply).unwrap(), e).unwrap() {
        e.input(input, now);
    }
    signed
}
