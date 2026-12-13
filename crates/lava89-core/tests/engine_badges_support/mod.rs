#![allow(dead_code, clippy::unwrap_used)]
//! Signed NIP-58 events and one helper that opens a `badges` view on the wire.
use super::common::{event, key, tag};
use super::engine_review_support::{accept, output};
use lava89_core::engine::{Engine, protocol as p, wire};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

pub fn pk(n: u8) -> String {
    key(n).public_key()
}
pub fn address(issuer: u8, d: &str) -> String {
    format!("30009:{}:{d}", pk(issuer))
}
pub fn definition(issuer: u8, d: &str, name: &str, at: u64) -> NostrEvent {
    event(
        issuer,
        30009,
        vec![
            tag(&["d", d]),
            tag(&["name", name]),
            tag(&["description", "For tests"]),
            tag(&[
                "image",
                &format!("https://badges.test/{d}.png"),
                "1024x1024",
            ]),
            tag(&["thumb", &format!("https://badges.test/{d}-64.png"), "64x64"]),
            tag(&[
                "thumb",
                &format!("https://badges.test/{d}-256.png"),
                "256x256",
            ]),
        ],
        "",
        at,
    )
}
/// An award signed by `signer` naming `badge` and `to`.
pub fn award(signer: u8, badge: &str, to: &[u8], at: u64) -> NostrEvent {
    let mut tags = vec![tag(&["a", badge])];
    tags.extend(to.iter().map(|n| tag(&["p", &pk(*n)])));
    event(signer, 8, tags, "", at)
}
/// A profile-badges list (`kind` 10008, or 30008 with the legacy `d`).
pub fn profile(holder: u8, kind: u16, pairs: &[(&str, &str)], at: u64) -> NostrEvent {
    let mut tags = vec![];
    if kind == 30008 {
        tags.push(tag(&["d", "profile_badges"]));
    }
    for (a, e) in pairs {
        tags.push(tag(&["a", a]));
        tags.push(tag(&["e", e]));
    }
    event(holder, kind, tags, "", at)
}

/// Rows and the `badges` state evidence for one opened query.
pub fn open(e: &mut Engine, query: Value) -> (Vec<Value>, Value) {
    let mut s = wire::Session::default();
    accept(
        &mut s,
        e,
        json!({"t":"open","sub":"b","query":query}),
        210_000,
    );
    accept(
        &mut s,
        e,
        json!({"t":"window","sub":"b","anchor":"top","before":0,"after":50}),
        210_000,
    );
    let mut rows = vec![];
    for step in 0..8 {
        e.tick(210_001 + step);
        for out in output(&mut s, e) {
            if out["t"] == "rows" {
                rows = out["rows"].as_array().cloned().unwrap_or_default();
            }
        }
    }
    // No relay answers here, so report a phase by hand; the session attaches
    // the view's `badges` evidence to it.
    let status = p::Output::Status {
        sub: "b".into(),
        state: "data".into(),
        asked_relays: 1,
        answered_relays: 1,
    };
    let mut evidence = Value::Null;
    for out in s.output(status, e) {
        let out = serde_json::to_value(out).unwrap();
        if out["t"] == "state" {
            evidence = out["state"]["badges"].clone();
        }
    }
    (rows, evidence)
}
pub fn holder(e: &mut Engine, n: u8) -> (Vec<Value>, Value) {
    open(e, json!({"source":"badges","pubkey":pk(n)}))
}
pub fn field<'a>(rows: &'a [Value], name: &str) -> Vec<&'a str> {
    rows.iter()
        .map(|r| r[name].as_str().unwrap_or(""))
        .collect()
}
