#![allow(clippy::expect_used)]
#[path = "engine_emoji_own/support.rs"]
mod support;
use lava89_core::engine::{Engine, protocol::Output};
use serde_json::json;
use support::*;
#[test]
fn silent_write_relay_delays_the_edit_but_answered_routes_complete_it() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY, OTHER]);
    let old = event(1, 10030, 10, "", vec![emoji("old")]);
    request(&mut engine, "add", &old.pubkey, change("new"), true, NOW);
    connected(&mut engine, NOW + 1);
    let signs = |outputs: Vec<Output>| outputs.iter().any(|out| matches!(out, Output::Sign { .. }));
    for step in 1..=79 {
        let at = NOW + step * 100;
        engine.tick(at);
        assert!(!signs(engine.drain()), "signed before the wait at {step}");
        for (relay, frame) in routed(&mut engine)
            .into_iter()
            .filter(|(relay, f)| f[0] == "REQ" && relay != OTHER)
        {
            if frame[2]["kinds"] == json!([10030]) {
                relay_event(&mut engine, &relay, &frame, &old, at + 1);
            }
            eose(&mut engine, &relay, &frame, at + 2);
        }
    }
    engine.tick(NOW + 8000);
    let draft = unsigned(engine.drain());
    assert_eq!(draft.kind, 10030);
    assert_eq!(draft.tags, vec![emoji("old"), emoji("new")]);
}
