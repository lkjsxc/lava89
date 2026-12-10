#![allow(clippy::expect_used)]
// Passive deletion watches: arrivals fold into one watch, and a watch that
// answered empty resumes from that answer instead of re-reading its history.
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
        .filter_map(|f| match f {
            Effect::Send(_, text) => serde_json::from_str(&text).ok(),
            _ => None,
        })
        .collect()
}
fn deletion(i: usize) -> NostrFilter {
    NostrFilter {
        kinds: Some(vec![5]),
        authors: Some(
            (0..3)
                .map(|a| format!("{:x}", a + 3 * i).repeat(64))
                .collect(),
        ),
        tags: [("e".to_string(), vec![format!("{i:x}").repeat(64)])].into(),
        limit: Some(200),
        ..Default::default()
    }
}
fn wants(count: usize) -> Vec<(String, NostrFilter, Query)> {
    (0..count)
        .map(|i| (format!("del{i}"), deletion(i), Query::default()))
        .collect()
}

#[test]
fn answered_arrival_buckets_fold_into_one_quiet_watch() {
    let mut n = Network::default();
    n.configure(vec![RELAY.into()], BASE_MS);
    n.relay_information(RELAY, r#"{"limitation":{"max_subscriptions":2}}"#);
    let store = lava89_core::store::Store::new(0);
    n.plan(wants(1), &store, BASE_MS);
    n.connected(RELAY, BASE_MS + 10);
    let (mut idle, mut merged, mut open) = (0, 0, std::collections::BTreeSet::new());
    let mut now = BASE_MS + 10;
    let mut arrivals = 1;
    while now < BASE_MS + 120_000 {
        // One more visible note (and its deletion bucket) every 2 s for 12 s.
        if arrivals < 6 && now >= BASE_MS + arrivals as u64 * 2_000 {
            arrivals += 1;
            n.plan(wants(arrivals), &store, now);
        }
        // A relay answer makes the engine plan again (profiles_changed).
        let mut answered = false;
        for f in frames(&mut n) {
            if f[0] == "CLOSE" {
                open.remove(&f[1].to_string());
            }
            if f[0] != "REQ" {
                continue;
            }
            open.insert(f[1].to_string());
            if now > BASE_MS + 30_000 {
                idle += 1;
            }
            if f[2]["#e"].as_array().is_some_and(|e| e.len() > 1) {
                merged += 1;
                // Each folded bucket had answered: only what is newer is asked.
                assert!(f[2]["since"].is_u64(), "merged without since: {f}");
            }
            n.message(RELAY, &json!(["EOSE", f[1]]).to_string(), now + 50);
            answered = true;
        }
        now += 250;
        if answered {
            n.plan(wants(arrivals), &store, now);
        }
        n.tick(now);
    }
    assert!(merged >= 1, "arrival buckets were folded");
    // Only the socket keepalive after 90 s of silence (network_silent.rs).
    assert!(
        idle <= 1,
        "nothing new while idle, so nothing is asked: {idle}"
    );
    assert_eq!(open.len(), 1, "one deletion watch stays open: {open:?}");
}

fn reconnect(unchecked_row: bool) -> Value {
    let mut n = Network::default();
    n.configure(vec![RELAY.into()], BASE_MS);
    let store = lava89_core::store::Store::new(0);
    n.plan(wants(1), &store, BASE_MS);
    n.connected(RELAY, BASE_MS + 10);
    n.tick(BASE_MS + 100);
    let head = frames(&mut n)
        .into_iter()
        .find(|f| f[0] == "REQ")
        .expect("deletion watch");
    if unchecked_row {
        let author = head[2]["authors"][0].clone();
        let mut row = serde_json::to_value(event(150, 5, "", vec![])).expect("row");
        row["pubkey"] = author;
        row["tags"] = json!([["e", head[2]["#e"][0]]]);
        n.message(
            RELAY,
            &json!(["EVENT", head[1], row]).to_string(),
            BASE_MS + 30,
        );
    }
    n.message(RELAY, &json!(["EOSE", head[1]]).to_string(), BASE_MS + 40);
    n.disconnected(RELAY, BASE_MS + 50);
    n.connected(RELAY, BASE_MS + 1_000);
    n.tick(BASE_MS + 1_100);
    frames(&mut n)
        .into_iter()
        .find(|f| f[0] == "REQ")
        .expect("resumed watch")
}

#[test]
fn an_empty_checked_answer_is_where_a_watch_resumes() {
    let resumed = reconnect(false);
    assert_eq!(resumed[2]["since"], json!(BASE_MS / 1000 - 120));
    // A row still unchecked at EOSE leaves no proof: replay the full span.
    let replay = reconnect(true);
    assert!(replay[2].get("since").is_none(), "{replay}");
}
