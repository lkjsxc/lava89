#![allow(clippy::expect_used)]
//! Answered background watches take turns on a full relay at a resting pace.
use lava89_core::engine::{
    network::{Effect, Network},
    protocol::Query,
};
use lava89_core::store::Store;
use lava89_protocol::NostrFilter;
use serde_json::{Value, json};

const RELAY: &str = "wss://fixture.local/";

fn requests(n: &mut Network) -> Vec<Value> {
    n.drain_effects()
        .into_iter()
        .filter_map(|e| match e {
            Effect::Send(_, text) => Some(serde_json::from_str::<Value>(&text).expect("frame")),
            _ => None,
        })
        .filter(|frame| frame[0] == "REQ")
        .collect()
}

fn deletions(sub: &str, note: &str) -> (String, NostrFilter, Query) {
    let mut filter = NostrFilter {
        kinds: Some(vec![5]),
        limit: Some(200),
        ..Default::default()
    };
    filter.tags.insert("e".into(), vec![note.repeat(64)]);
    (sub.into(), filter, Query::default())
}

/// Tick every 100 ms, answer each REQ with EOSE, and count the requests sent.
fn run(n: &mut Network, from: u64, to: u64) -> usize {
    let mut sent = 0;
    for now in (from..=to).step_by(100) {
        n.tick(now);
        for request in requests(n) {
            sent += 1;
            n.message(RELAY, &json!(["EOSE", request[1]]).to_string(), now);
        }
    }
    sent
}

#[test]
fn answered_deletion_watches_rest_before_displacing_each_other_again() {
    let mut n = Network::default();
    n.configure(vec![RELAY.into()], 0);
    n.relay_information(RELAY, r#"{"limitation":{"max_subscriptions":1}}"#);
    let wants = vec![deletions("a", "a"), deletions("b", "b")];
    n.plan(wants.clone(), &Store::new(16), 0);
    n.connected(RELAY, 1);
    // Each watch is asked once; the first is displaced after its EOSE.
    assert_eq!(run(&mut n, 100, 3000), 2);
    // Neither displaces the other again while both are answered and resting.
    n.plan(wants.clone(), &Store::new(16), 3100);
    assert_eq!(run(&mut n, 3100, 55_000), 0);
    // The rest ends: the waiting watch takes its turn, once.
    assert_eq!(run(&mut n, 55_100, 70_000), 1);
}

#[test]
fn a_resting_watch_uses_a_free_slot_at_once() {
    let mut n = Network::default();
    n.configure(vec![RELAY.into()], 0);
    n.relay_information(RELAY, r#"{"limitation":{"max_subscriptions":1}}"#);
    let wants = vec![deletions("a", "a"), deletions("b", "b")];
    n.plan(wants, &Store::new(16), 0);
    n.connected(RELAY, 1);
    assert_eq!(run(&mut n, 100, 3000), 2);
    n.relay_information(RELAY, r#"{"limitation":{"max_subscriptions":2}}"#);
    assert_eq!(run(&mut n, 3100, 5000), 1);
}

#[test]
fn answered_profile_total_and_account_lookup_yield_to_live_notifications() {
    use lava89_core::engine::protocol::Source;
    let account = "a".repeat(64);
    let target = "b".repeat(64);
    let mut notifications = NostrFilter {
        kinds: Some(vec![1, 6, 7, 16, 42, 1111, 9735]),
        limit: Some(200),
        ..Default::default()
    };
    notifications.tags.insert("p".into(), vec![account.clone()]);
    for (author, kinds, limit) in [
        (target.clone(), vec![1], 200),
        (account.clone(), vec![10000, 10002, 10003, 10030, 10063], 7),
    ] {
        let mut n = Network::default();
        n.configure(vec![RELAY.into()], 0);
        n.relay_information(RELAY, r#"{"limitation":{"max_subscriptions":1}}"#);
        let wants = vec![
            (
                "inbox".into(),
                notifications.clone(),
                Query {
                    source: Source::Notifications,
                    account: Some(account.clone()),
                    ..Default::default()
                },
            ),
            (
                "profile".into(),
                NostrFilter {
                    kinds: Some(kinds.clone()),
                    authors: Some(vec![author]),
                    limit: Some(limit),
                    ..Default::default()
                },
                Query {
                    source: Source::Profile,
                    account: Some(account.clone()),
                    target: Some(target.clone()),
                    ..Default::default()
                },
            ),
        ];
        n.plan(wants.clone(), &Store::new(16), 0);
        n.connected(RELAY, 1);
        let mut sent = vec![];
        for now in (100..=10_000).step_by(100) {
            n.tick(now);
            for request in requests(&mut n) {
                sent.push(request[2]["kinds"].clone());
                n.message(RELAY, &json!(["EOSE", request[1]]).to_string(), now);
            }
        }
        assert!(sent.contains(&json!(kinds)), "{sent:?}");
        assert_eq!(sent.last(), Some(&json!(notifications.kinds)), "{sent:?}");
        n.plan(wants, &Store::new(16), 10_100);
        assert_eq!(run(&mut n, 10_100, 55_000), 0, "{sent:?}");
        assert!(run(&mut n, 55_100, 75_000) > 0);
    }
}
