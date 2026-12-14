#![allow(dead_code, clippy::unwrap_used)]
//! Signed NIP-58 events, a helper that opens a `badges` view on the wire, and
//! one that opens it against a relay.
use super::common::{event, key, tag};
use super::engine_review_support::{RELAY, accept, frames, output};
use lava89_core::engine::{Engine, protocol as p, wire};
use lava89_protocol::{NostrEvent, matches_filter, parse_filter_value};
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
    open_window(e, query, 50)
}
/// `open` with a window of `after` rows below the top.
pub fn open_window(e: &mut Engine, query: Value, after: usize) -> (Vec<Value>, Value) {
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
        json!({"t":"window","sub":"b","anchor":"top","before":0,"after":after}),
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

/// Opens only `query` with `stored` already retained, against one relay that
/// answers every REQ from `held` with at most each filter's `limit` newest
/// matches. A `careless` relay ignores `authors` on kind-5 reads.
pub fn relay_rows(
    query: Value,
    stored: &[NostrEvent],
    held: &[NostrEvent],
    careless: bool,
) -> Vec<Value> {
    let mut e = Engine::new();
    e.input(
        p::Input::Configure {
            relays: vec![RELAY.into()],
        },
        0,
    );
    for ev in stored {
        e.store.insert(ev.clone(), None);
    }
    let mut s = wire::Session::default();
    accept(
        &mut s,
        &mut e,
        json!({"t":"open","sub":"b","query":query.clone()}),
        0,
    );
    accept(
        &mut s,
        &mut e,
        json!({"t":"window","sub":"b","anchor":"top","before":0,"after":250}),
        0,
    );
    e.network.connected(RELAY, 1);
    for now in (100..20_000).step_by(100) {
        for f in frames(&mut e).iter().filter(|f| f[0] == "REQ") {
            for raw in &f.as_array().unwrap()[2..] {
                let mut filter = parse_filter_value(raw).expect("filter");
                if careless && filter.kinds.as_deref() == Some(&[5]) {
                    filter.authors = None;
                }
                let mut hits: Vec<&NostrEvent> = held
                    .iter()
                    .filter(|ev| matches_filter(ev, &filter))
                    .collect();
                hits.sort_by_key(|ev| std::cmp::Reverse(ev.created_at));
                hits.truncate(filter.limit.unwrap_or(500) as usize);
                for ev in hits {
                    let text = json!(["EVENT", f[1], ev]).to_string();
                    if let Some(ev) = e.network.message(RELAY, &text, now) {
                        e.enqueue(RELAY.into(), ev);
                    }
                }
            }
            e.network
                .message(RELAY, &json!(["EOSE", f[1]]).to_string(), now);
        }
        e.tick(now);
        output(&mut s, &mut e);
    }
    open_window(&mut e, query, 250).0
}
