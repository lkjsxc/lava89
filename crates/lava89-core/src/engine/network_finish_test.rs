#![allow(clippy::expect_used)]
//! Count reads cut by a view switch finish to their EOSE; other reads close.
use super::*;
use crate::engine::network::Effect;
use crate::store::Store;

const A: &str = "wss://a.test/";
const START: u64 = 1_800_000_000_000;

fn followers() -> NostrFilter {
    let mut f = NostrFilter {
        kinds: Some(vec![3]),
        limit: Some(200),
        ..Default::default()
    };
    f.tags.insert("p".into(), vec!["a".repeat(64)]);
    f
}

fn feed() -> NostrFilter {
    NostrFilter {
        kinds: Some(vec![1, 6]),
        authors: Some(vec!["a".repeat(64), "b".repeat(64)]),
        limit: Some(50),
        ..Default::default()
    }
}

/// Plan one view on a fresh network and return it with its REQ's wire id.
fn opened(filter: NostrFilter, store: &Store) -> (Network, String) {
    let mut n = Network::default();
    n.configure(vec![A.into()], START);
    n.plan(
        vec![("view".into(), filter, Default::default())],
        store,
        START,
    );
    n.connected(A, START + 1);
    n.tick(START + 100);
    let wire = sent(&mut n, "REQ").pop().expect("one REQ");
    (n, wire)
}

fn sent(n: &mut Network, verb: &str) -> Vec<String> {
    n.drain_effects()
        .into_iter()
        .filter_map(|e| match e {
            Effect::Send(_, raw) => {
                let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
                (v[0] == verb).then(|| v[1].as_str().map(str::to_owned))?
            }
            _ => None,
        })
        .collect()
}

#[test]
fn a_count_read_left_before_its_eose_finishes_and_becomes_the_watermark() {
    let store = Store::new(10);
    let (mut n, wire) = opened(followers(), &store);
    // The view leaves 150 ms after the REQ: the read keeps its wire.
    n.plan(vec![], &store, START + 250);
    assert!(!sent(&mut n, "CLOSE").contains(&wire));
    assert!(
        n.requests
            .values()
            .any(|r| r.members.contains(FINISH_MEMBER))
    );
    // Its EOSE closes it and the next plan records the answer and drops it.
    let eose = serde_json::json!(["EOSE", wire]).to_string();
    n.message(A, &eose, START + 400);
    assert!(sent(&mut n, "CLOSE").contains(&wire));
    n.plan(vec![], &store, START + 500);
    assert!(n.requests.is_empty());
    assert_eq!(
        n.answered.count_watermark(A, &followers()),
        Some((START + 400) / 1000 + 1)
    );
}

#[test]
fn a_feed_page_or_a_stalled_count_read_still_closes_at_once() {
    let store = Store::new(10);
    let (mut n, wire) = opened(feed(), &store);
    n.plan(vec![], &store, START + 250);
    assert!(sent(&mut n, "CLOSE").contains(&wire));
    assert!(n.requests.is_empty());

    let (mut n, wire) = opened(followers(), &store);
    n.plan(vec![], &store, START + 100 + FINISH_MS);
    assert!(sent(&mut n, "CLOSE").contains(&wire));
    assert!(n.requests.is_empty());
}

#[test]
fn a_finishing_read_is_closed_once_its_grace_ends_without_an_eose() {
    let store = Store::new(10);
    let (mut n, wire) = opened(followers(), &store);
    n.plan(vec![], &store, START + 250);
    assert!(!sent(&mut n, "CLOSE").contains(&wire));
    n.plan(vec![], &store, START + 100 + FINISH_MS);
    assert!(sent(&mut n, "CLOSE").contains(&wire));
    assert!(n.requests.is_empty());
}

#[test]
fn a_view_that_returns_adopts_its_finishing_read() {
    let store = Store::new(10);
    let (mut n, wire) = opened(followers(), &store);
    n.plan(vec![], &store, START + 250);
    n.plan(
        vec![("back".into(), followers(), Default::default())],
        &store,
        START + 300,
    );
    n.tick(START + 310);
    let effects = n.drain_effects();
    assert!(!effects.iter().any(|e| matches!(e, Effect::Send(..))));
    let r = n.requests.values().next().expect("adopted");
    assert_eq!(r.wire_id, wire);
    assert!(r.members.contains("back") && !r.members.contains(FINISH_MEMBER));
}

#[test]
fn a_finishing_read_yields_a_full_relay_to_the_next_view() {
    let store = Store::new(10);
    let (mut n, wire) = opened(followers(), &store);
    n.relay_information(A, r#"{"limitation":{"max_subscriptions":1}}"#);
    n.plan(
        vec![("next".into(), feed(), Default::default())],
        &store,
        START + 250,
    );
    assert!(sent(&mut n, "CLOSE").contains(&wire));
    assert!(
        !n.requests
            .values()
            .any(|r| r.members.contains(FINISH_MEMBER))
    );
}
