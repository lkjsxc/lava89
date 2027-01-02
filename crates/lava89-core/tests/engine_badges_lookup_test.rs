#![allow(clippy::unwrap_used, clippy::expect_used)]
//! Badge lookups that not every relay can answer: a pinned award whose hinted
//! relay is down, and definitions behind many that no relay has.
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
#[path = "engine_badges_support/mod.rs"]
mod support;
use common::{event, tag};
use engine_review_support::{RELAY, accept, output};
use lava89_core::engine::{Engine, network::Effect, protocol as p, wire};
use serde_json::{Value, json};
use support::{address, award, definition, pk, relay_rows};

#[test]
fn a_pin_is_missing_once_one_relay_answered_and_the_hinted_one_failed() {
    let a = address(4, "a");
    let pair = tag(&["e", &"f".repeat(64), "wss://gone.test/"]);
    let mut e = Engine::new();
    let relays = vec![RELAY.into()];
    e.input(p::Input::Configure { relays }, 0);
    e.store
        .insert(event(1, 10008, vec![tag(&["a", &a]), pair], "", 50), None);
    let mut s = wire::Session::default();
    let query = json!({"source":"badges","pubkey":pk(1)});
    accept(
        &mut s,
        &mut e,
        json!({"t":"open","sub":"b","query":query}),
        0,
    );
    assert_eq!(settle(&mut e, &mut s).0, "missing");
}

fn settle(e: &mut Engine, s: &mut wire::Session) -> (Value, Value) {
    let mut status = Value::Null;
    let mut bottom = Value::Null;
    for now in (100..60_000).step_by(100) {
        for effect in e.network.drain_effects() {
            match effect {
                // The hinted relay never connects; the read relay has no award.
                Effect::Connect(url) if url == RELAY => e.network.connected(RELAY, now),
                Effect::Send(url, text) => {
                    let frame: Value = serde_json::from_str(&text).unwrap();
                    if frame[0] == "REQ" {
                        let end = json!(["EOSE", frame[1]]).to_string();
                        e.network.message(&url, &end, now);
                    }
                }
                _ => {}
            }
        }
        e.tick(now);
        for out in output(s, e) {
            if out["atBottom"].is_boolean() {
                bottom = out["atBottom"].clone();
            }
            for row in out["rows"].as_array().into_iter().flatten() {
                status = row["status"].clone();
            }
            for op in out["ops"].as_array().into_iter().flatten() {
                status = op["row"]["status"].clone();
            }
        }
    }
    (status, bottom)
}

#[test]
fn pins_and_bookmarks_end_when_one_relay_is_down() {
    for (kind, q) in [
        (10001, json!({"source":"pins","pubkey":pk(1)})),
        (10003, json!({"source":"bookmarks","account":pk(1)})),
    ] {
        let mut e = Engine::new();
        let relays = vec![RELAY.into(), "wss://gone.test/".into()];
        e.input(p::Input::Configure { relays }, 0);
        e.store.insert(
            event(1, kind, vec![tag(&["e", &"f".repeat(64)])], "", 50),
            None,
        );
        let mut s = wire::Session::default();
        accept(&mut s, &mut e, json!({"t":"open","sub":"b","query":q}), 0);
        assert_eq!(settle(&mut e, &mut s).1, true, "kind {kind}");
    }
}

#[test]
fn absent_definitions_do_not_keep_later_ones_from_loading() {
    let mut held = vec![];
    for i in 0..100u64 {
        let d = format!("d{i:03}");
        held.push(award(4, &address(4, &d), &[1], 1000 - i));
        // No relay has the definitions of the 70 badges shown first.
        if i >= 70 {
            held.push(definition(4, &d, &d, 1));
        }
    }
    let rows = relay_rows(json!({"source":"badges","pubkey":pk(1)}), &[], &held, false);
    assert_eq!(rows.len(), 100);
    let defined = rows.iter().filter(|r| r["defined"] == true).count();
    assert_eq!(defined, 30);
}
