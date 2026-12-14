#![allow(dead_code, clippy::unwrap_used)]
//! Signed NIP-52 events and a `calendar` subscription for the calendar tests.
use super::engine_review_support::{accept, output};
use lava89_core::engine::{Engine, wire};
use lava89_nips::{event::UnsignedEvent, keys::SecretKey};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

pub fn key(byte: u8) -> SecretKey {
    SecretKey::from_bytes([byte; 32]).unwrap()
}
pub fn pk(byte: u8) -> String {
    key(byte).public_key()
}
pub fn event(author: u8, kind: u16, tags: &[&[&str]], content: &str, at: u64) -> NostrEvent {
    let tags = tags
        .iter()
        .map(|t| t.iter().map(|s| (*s).to_owned()).collect())
        .collect();
    let signed = UnsignedEvent::new(pk(author), at, kind, tags, content)
        .sign(&key(author), &[author; 32])
        .unwrap();
    serde_json::from_value(serde_json::to_value(&signed).unwrap()).unwrap()
}
pub fn address(kind: u16, author: u8, d: &str) -> String {
    format!("{kind}:{}:{d}", pk(author))
}

/// Rows of one `calendar` subscription after the engine settles.
pub fn rows(e: &mut Engine, query: Value) -> Vec<Value> {
    let mut s = wire::Session::default();
    let mut query = query;
    query["source"] = json!("calendar");
    accept(
        &mut s,
        e,
        json!({"t":"open","sub":"c","query":query}),
        210_000,
    );
    accept(
        &mut s,
        e,
        json!({"t":"window","sub":"c","anchor":"top","before":0,"after":500}),
        210_000,
    );
    let mut rows = vec![];
    for step in 0..20 {
        e.tick(210_001 + step);
        for out in output(&mut s, e) {
            if out["t"] == "rows" {
                rows = out["rows"].as_array().cloned().unwrap_or_default();
            }
        }
    }
    rows.into_iter()
        .filter(|r| r["kind"] == "calendarEvent")
        .collect()
}
pub fn titles(rows: &[Value]) -> Vec<String> {
    rows.iter()
        .map(|r| r["title"].as_str().unwrap_or("").to_owned())
        .collect()
}
