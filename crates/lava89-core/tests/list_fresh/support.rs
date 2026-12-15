#![allow(dead_code, clippy::expect_used, clippy::panic)]
//! Shared helpers for the follow/mute edit freshness tests (Duet 52 item 1).
use crate::support::{NOW, OTHER, RELAY, configure, event};
use lava89_core::engine::{Engine, network::Effect, protocol};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};
pub const FAST: &str = RELAY;
pub const SLOW: &str = OTHER;

pub fn pk(seed: u8) -> String {
    event(seed, 1, 1, "", vec![]).pubkey
}
pub fn p(seed: u8) -> Vec<String> {
    vec!["p".into(), pk(seed)]
}
/// The engine with two connected relays, holding this device's cached (stale) list.
pub fn engine(cached: &NostrEvent) -> Engine {
    let mut e = Engine::new();
    configure(&mut e, &[FAST, SLOW]);
    e.store.insert(cached.clone(), None);
    e.drain();
    e
}
/// Frames sent since the last call, with their relay.
pub fn sent(e: &mut Engine) -> Vec<(String, Value)> {
    e.network
        .drain_effects()
        .into_iter()
        .filter_map(|effect| match effect {
            Effect::Send(relay, text) => {
                Some((relay, serde_json::from_str(&text).expect("relay frame")))
            }
            _ => None,
        })
        .collect()
}
/// The list-edit read this action sent to `relay`: the account's `kind` list alone.
pub fn read<'a>(frames: &'a [(String, Value)], relay: &str, kind: u64) -> &'a Value {
    frames
        .iter()
        .find(|(r, f)| r == relay && f[0] == "REQ" && f[2]["kinds"] == json!([kind]))
        .map(|(_, f)| f)
        .unwrap_or_else(|| panic!("no kind {kind} list read to {relay}: {frames:?}"))
}
pub fn answer(e: &mut Engine, relay: &str, req: &Value, list: Option<&NostrEvent>, now: u64) {
    if let Some(list) = list {
        let received = e
            .network
            .message(relay, &json!(["EVENT", req[1], list]).to_string(), now)
            .expect("requested relay event");
        e.enqueue(relay.into(), received);
    }
    e.network
        .message(relay, &json!(["EOSE", req[1]]).to_string(), now);
    e.tick(now);
}
pub fn act(e: &mut Engine, account: &str, action: protocol::Action) -> Vec<protocol::Output> {
    e.input(
        protocol::Input::Action {
            req: "edit".into(),
            account: account.into(),
            action,
        },
        NOW + 10,
    );
    let mut out = e.drain();
    // Relays open on demand: this edit's read is what connects them.
    e.network.connected(FAST, NOW + 11);
    e.network.connected(SLOW, NOW + 11);
    e.tick(NOW + 100);
    out.extend(e.drain());
    out
}
pub fn signed(out: &[protocol::Output]) -> Option<&lava89_protocol::UnsignedNostrEvent> {
    out.iter().find_map(|o| match o {
        protocol::Output::Sign { event, .. } => Some(event),
        _ => None,
    })
}
pub fn refused(out: &[protocol::Output]) -> Option<&str> {
    out.iter().find_map(|o| match o {
        protocol::Output::Error { code, .. } => Some(code.as_str()),
        _ => None,
    })
}
