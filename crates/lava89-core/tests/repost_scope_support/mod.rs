//! Signed repost fixtures and attribution readers shared by the repost scope tests.
#![allow(dead_code, clippy::expect_used, clippy::unwrap_used)]
pub use super::engine_review_support::{accept, output};
pub use lava89_core::engine::{Engine, wire::Session};
pub use lava89_protocol::NostrEvent;
use lava89_protocol::{
    EventTemplate, SecretKeyBytes, finalize_event, parse_secret_key_hex, public_key_from_secret,
};
pub use serde_json::{Value, json};

pub const NOW: u64 = 40_000;
/// (actor, act id, act time) per named reposter.
pub type Named = Vec<(String, String, u64)>;
/// Named reposters, `others` and the aggregate time.
pub type Attribution = (Named, u64, u64);
pub fn key(n: u8) -> SecretKeyBytes {
    parse_secret_key_hex(&format!("{n:02x}").repeat(32)).unwrap()
}
pub fn pk(n: u8) -> String {
    public_key_from_secret(&key(n)).unwrap()
}
pub fn sign(n: u8, at: u64, kind: u64, tags: &[&[&str]]) -> NostrEvent {
    let tags = tags
        .iter()
        .map(|t| t.iter().map(|v| v.to_string()).collect())
        .collect();
    let template = EventTemplate {
        pubkey: None,
        created_at: at,
        kind,
        content: String::new(),
        tags,
    };
    finalize_event(&template, &key(n)).unwrap()
}
pub fn repost(n: u8, at: u64, kind: u64, note: &NostrEvent) -> NostrEvent {
    sign(
        n,
        at,
        kind,
        &[&["e", &note.id], &["p", &note.pubkey], &["k", "1"]],
    )
}
pub fn ingest(e: &mut Engine, events: &[&NostrEvent]) {
    for event in events {
        e.enqueue("cache".into(), (*event).clone());
    }
    e.tick(NOW);
}
/// Viewer 1 follows 2 and 3; 20 wrote the old note and is not followed.
pub fn fixture(extra: &[&NostrEvent]) -> (Engine, NostrEvent) {
    let mut e = Engine::new();
    let note = sign(20, 10, 1, &[]);
    let follows = sign(1, 5, 3, &[&["p", &pk(2)], &["p", &pk(3)]]);
    ingest(&mut e, &[&note, &follows]);
    ingest(&mut e, extra);
    (e, note)
}
pub fn find(out: &[Value], id: &str) -> Option<Value> {
    fn walk(v: &Value, id: &str, hit: &mut Option<Value>) {
        match v {
            Value::Object(map) => {
                if map.get("id").and_then(Value::as_str) == Some(id) && map.contains_key("kind") {
                    *hit = Some(v.clone());
                }
                map.values().for_each(|v| walk(v, id, hit));
            }
            Value::Array(items) => items.iter().for_each(|v| walk(v, id, hit)),
            _ => {}
        }
    }
    let mut hit = None;
    out.iter().for_each(|v| walk(v, id, &mut hit));
    hit
}
/// Opens a fresh window on `query` at the top or at an absolute time and returns the drawn output.
pub fn open(e: &mut Engine, query: Value, pivot: bool) -> Vec<Value> {
    let mut s = Session::default();
    accept(&mut s, e, json!({"t":"open","sub":"s","query":query}), NOW);
    output(&mut s, e);
    let anchor = if pivot {
        json!({"at": NOW * 1000})
    } else {
        json!("top")
    };
    accept(
        &mut s,
        e,
        json!({"t":"window","sub":"s","anchor":anchor,"before":6,"after":6}),
        NOW,
    );
    output(&mut s, e)
}
pub fn home(e: &mut Engine, pivot: bool) -> Vec<Value> {
    open(e, json!({"source":"home","account":pk(1)}), pivot)
}
pub fn named(row: &Value) -> Attribution {
    let by = &row["repostedBy"];
    let actors = by["actors"].as_array().cloned().unwrap_or_default();
    let list = actors
        .iter()
        .enumerate()
        .map(|(i, a)| {
            let act = &by["acts"][i];
            (
                a["pubkey"].as_str().unwrap().into(),
                act["id"].as_str().unwrap().into(),
                act["at"].as_u64().unwrap(),
            )
        })
        .collect();
    (
        list,
        by["others"].as_u64().unwrap_or(0),
        by["at"].as_u64().unwrap_or(0),
    )
}
pub fn both(e: &mut Engine, note: &NostrEvent) -> Vec<Attribution> {
    [false, true]
        .map(|pivot| named(&find(&home(e, pivot), &note.id).expect("row")))
        .to_vec()
}
pub fn one(r: &NostrEvent) -> Named {
    vec![(r.pubkey.clone(), r.id.clone(), r.created_at * 1000)]
}
