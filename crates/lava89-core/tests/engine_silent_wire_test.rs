#![allow(clippy::expect_used)]
// A quiet live subscription is normal. A quiet socket gets one small keepalive
// request; its answer keeps the other quiet wires open until the long check.
mod engine_review_support;
use engine_review_support::*;
use lava89_core::engine::{
    network::{Effect, Network},
    protocol::Query,
};
use lava89_protocol::NostrFilter;
use serde_json::{Value, json};
const BASE_MS: u64 = 200_000;

fn frames(n: &mut Network) -> Vec<Value> {
    n.drain_effects()
        .into_iter()
        .filter_map(|f| {
            // The keepalive answer keeps the socket; it is never reopened.
            assert!(!matches!(f, Effect::Disconnect(_)), "reconnected");
            match f {
                Effect::Send(_, text) => serde_json::from_str(&text).ok(),
                _ => None,
            }
        })
        .collect()
}
fn wants() -> Vec<(String, NostrFilter, Query)> {
    (0..3)
        .map(|i| {
            let filter = NostrFilter {
                kinds: Some(vec![1]),
                authors: Some((0..=i).map(|a| format!("{:064x}", a + 1)).collect()),
                limit: Some(200),
                ..Default::default()
            };
            (format!("feed{i}"), filter, Query::default())
        })
        .collect()
}

#[test]
fn a_silent_relay_is_probed_once_and_quiet_wires_wait() {
    let mut n = Network::default();
    n.configure(vec![RELAY.into()], BASE_MS);
    n.relay_information(RELAY, r#"{"limitation":{"max_subscriptions":4}}"#);
    let store = lava89_core::store::Store::new(0);
    n.plan(wants(), &store, BASE_MS);
    n.connected(RELAY, BASE_MS + 10);
    let mut sent = Vec::new();
    let mut now = BASE_MS + 10;
    while now < BASE_MS + 1_000_000 {
        for f in frames(&mut n) {
            if f[0] != "REQ" {
                continue;
            }
            sent.push(now - BASE_MS);
            n.message(RELAY, &json!(["EOSE", f[1]]).to_string(), now + 50);
        }
        now += 1_000;
        n.tick(now);
    }
    let first = sent.iter().filter(|at| **at < 60_000).count();
    let later: Vec<_> = sent.iter().filter(|at| **at >= 60_000).collect();
    assert!(first >= 1, "initial requests: {sent:?}");
    // One keepalive per 90 s quiet span, not every quiet wire every 2 min.
    let before_long = later.iter().filter(|at| ***at < 900_000).count();
    assert!(before_long <= 10, "keepalives only: {later:?}");
    // Past the long check, every quiet wire has been asked again.
    assert!(
        later.len() >= before_long + 2,
        "long check re-asks: {later:?}"
    );
}
