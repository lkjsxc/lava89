#![allow(dead_code, clippy::expect_used, clippy::panic)]
#[path = "../engine_pins/support.rs"]
mod pins;
use lava89_core::engine::{
    Engine,
    network::Effect,
    protocol::{self, Output},
};
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};
#[allow(unused_imports)]
pub use pins::{NOW, OTHER, RELAY, configure, eose, error, event, relay_event, signed, unsigned};
use serde_json::{Value, json};

pub fn emoji(code: &str) -> Vec<String> {
    vec![
        "emoji".into(),
        code.into(),
        format!("https://images.test/{code}.png"),
    ]
}
pub fn change(code: &str) -> Value {
    json!({"type":"emoji","code":code,"url":format!("https://images.test/{code}.png")})
}
pub fn request(engine: &mut Engine, req: &str, account: &str, change: Value, on: bool, now: u64) {
    engine.input(
        protocol::Input::Action {
            req: req.into(),
            account: account.into(),
            action: serde_json::from_value(json!({"type":"emojiEdit","change":change,"on":on}))
                .expect("emoji edit"),
        },
        now,
    );
}
pub fn routed(engine: &mut Engine) -> Vec<(String, Value)> {
    engine
        .network
        .drain_effects()
        .into_iter()
        .filter_map(|effect| match effect {
            Effect::Send(relay, text) => Some((relay, serde_json::from_str(&text).expect("frame"))),
            _ => None,
        })
        .collect()
}
pub fn connected(engine: &mut Engine, now: u64) {
    for relay in [RELAY, OTHER] {
        engine.network.connected(relay, now);
    }
}
pub fn settle(engine: &mut Engine, response: Option<&NostrEvent>, now: u64) -> Vec<Output> {
    connected(engine, now);
    let mut out = engine.drain();
    for step in 0..30 {
        let at = now + step * 100;
        engine.tick(at);
        out.extend(engine.drain());
        for (relay, frame) in routed(engine)
            .into_iter()
            .filter(|(_, frame)| frame[0] == "REQ")
        {
            if frame
                .as_array()
                .expect("REQ")
                .iter()
                .skip(2)
                .any(|f| f["kinds"] == json!([10030]))
                && let Some(response) = response
            {
                relay_event(engine, &relay, &frame, response, at + 1);
            }
            eose(engine, &relay, &frame, at + 2);
        }
        if out
            .iter()
            .any(|out| matches!(out, Output::Sign { .. } | Output::Error { .. }))
        {
            return out;
        }
    }
    out
}
pub fn finish(engine: &mut Engine, req: &str, draft: UnsignedNostrEvent, now: u64) -> NostrEvent {
    let event = signed(1, draft);
    engine.input(
        protocol::Input::Signed {
            req: req.into(),
            event: Some(event.clone()),
            error: None,
        },
        now,
    );
    event
}
pub fn retry(engine: &mut Engine, req: &str, account: &str, id: &str, now: u64) {
    engine.input(
        protocol::Input::Action {
            req: req.into(),
            account: account.into(),
            action: protocol::Action::EmojiRetry { id: id.into() },
        },
        now,
    );
}
