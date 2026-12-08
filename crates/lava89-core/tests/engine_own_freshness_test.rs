#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::{RELAY, frames};
use lava89_core::engine::{Engine, protocol::Input};
use lava89_protocol::{EventTemplate, NostrEvent, finalize_event, generate_secret_key};
use serde_json::{Value, json};
use std::collections::BTreeSet;

const OWNER_KINDS: [u64; 6] = [0, 3, 10000, 10001, 10002, 10063];

fn records(at: u64) -> Vec<NostrEvent> {
    let key = generate_secret_key();
    OWNER_KINDS
        .into_iter()
        .map(|kind| {
            finalize_event(
                &EventTemplate {
                    pubkey: None,
                    created_at: at,
                    kind,
                    tags: vec![],
                    content: String::new(),
                },
                &key,
            )
            .expect("record")
        })
        .collect()
}
fn requests(e: &mut Engine) -> Vec<Value> {
    frames(e).into_iter().filter(|f| f[0] == "REQ").collect()
}
fn finish(e: &mut Engine, req: &Value, event: &NostrEvent, now: u64) {
    let received = e
        .network
        .message(RELAY, &json!(["EVENT", req[1], event]).to_string(), now)
        .expect("matching request");
    e.network.event(RELAY, &received, now);
    e.network
        .message(RELAY, &json!(["EOSE", req[1]]).to_string(), now + 1);
}

// Account notification heads and exact cached profile reads share the same slot.
// They are valid work, but neither proves discovery of a newer owner record.
fn auxiliary(e: &mut Engine, req: &Value, events: &[NostrEvent], now: u64) -> bool {
    let filter = &req[2];
    if let Some(ids) = filter["ids"].as_array() {
        assert_eq!(ids.len(), 1);
        let event = events
            .iter()
            .find(|event| ids[0] == event.id)
            .expect("cached fixture ID");
        finish(e, req, event, now);
        return true;
    }
    if let Some(people) = filter["#p"].as_array() {
        assert!(
            filter["authors"].is_null(),
            "unexpected notification request: {req}"
        );
        assert!(
            filter["ids"].is_null(),
            "unexpected notification request: {req}"
        );
        assert_eq!(people.len(), 1);
        assert!(events.iter().any(|event| people[0] == event.pubkey));
        assert!(
            filter["kinds"]
                .as_array()
                .expect("notification kinds")
                .contains(&json!(7)),
            "unexpected notification request: {req}"
        );
        e.network
            .message(RELAY, &json!(["EOSE", req[1]]).to_string(), now + 1);
        return true;
    }
    false
}

fn collect_owners(
    e: &mut Engine,
    events: &[NostrEvent],
    expected: &BTreeSet<(String, u64)>,
    start: u64,
) -> u64 {
    let mut fetched = BTreeSet::new();
    // Include bounded turns for live heads while retaining one physical slot.
    let owners: BTreeSet<_> = events.iter().map(|event| &event.pubkey).collect();
    let turns = (expected.len() + events.len() + owners.len() + 10) as u64;
    for index in 0..turns {
        let now = start + index * 200;
        e.network.tick(now);
        let batch = requests(e);
        assert!(batch.len() <= 1, "one request per relay turn");
        for req in batch {
            assert_eq!(req.as_array().expect("REQ").len(), 3);
            assert_eq!(req[2]["limit"], 1);
            if auxiliary(e, &req, events, now + 1) {
                continue;
            }
            assert!(req[2]["authors"].is_array(), "unexpected request: {req}");
            assert_eq!(req[2]["authors"].as_array().expect("authors").len(), 1);
            assert_eq!(req[2]["kinds"].as_array().expect("kinds").len(), 1);
            let event = events
                .iter()
                .find(|event| {
                    req[2]["authors"][0] == event.pubkey && req[2]["kinds"][0] == event.kind
                })
                .expect("owner kind");
            let pair = (event.pubkey.clone(), event.kind);
            assert!(
                expected.contains(&pair),
                "unexpected owner discovery: {req}"
            );
            assert!(fetched.insert(pair), "owner kind must not repeat");
            // A held record is not downloaded again; only a newer version is asked.
            assert_eq!(req[2]["since"], event.created_at + 1);
            e.network
                .message(RELAY, &json!(["EOSE", req[1]]).to_string(), now + 2);
        }
        if &fetched == expected {
            return now;
        }
    }
    assert_eq!(
        &fetched, expected,
        "every owner record must refresh within bounded turns"
    );
    start + turns * 200
}

#[test]
fn every_cached_device_owner_asks_each_kind_for_newer_versions_on_a_single_slot() {
    let mut e = Engine::new();
    e.network.configure(vec![RELAY.into()], 0);
    e.network.relay_information(
        RELAY,
        &json!({"limitation":{"max_subscriptions":1,"max_filters":1,"max_limit":1}}).to_string(),
    );
    let events: Vec<_> = records(10).into_iter().chain(records(20)).collect();
    let accounts: Vec<_> = events.iter().map(|e| e.pubkey.clone()).collect();
    for event in &events {
        e.store.insert(event.clone(), Some("cache"));
    }
    e.discover_accounts(accounts, vec![], 0);
    e.network.connected(RELAY, 1);
    let expected = events
        .iter()
        .map(|event| (event.pubkey.clone(), event.kind))
        .collect();
    let completed_at = collect_owners(&mut e, &events, &expected, 1);
    // Sign-in refreshes every owner record again without moving simulated time backwards.
    let refresh_at = completed_at + 101;
    e.refresh_account(&events[0].pubkey, refresh_at);
    let refreshed = OWNER_KINDS
        .into_iter()
        .map(|kind| (events[0].pubkey.clone(), kind))
        .collect();
    collect_owners(&mut e, &events, &refreshed, refresh_at);
}

#[test]
fn device_owner_removal_and_page_hiding_release_freshness_requests() {
    let mut e = Engine::new();
    e.network.configure(vec![RELAY.into()], 0);
    let account = records(10)[0].pubkey.clone();
    e.discover_accounts(vec![account.clone()], vec![], 0);
    e.network.connected(RELAY, 1);
    assert_eq!(requests(&mut e).len(), 1);
    e.discover_accounts(vec![], vec![], 101);
    assert!(frames(&mut e).iter().any(|f| f[0] == "CLOSE"));
    e.discover_accounts(vec![account], vec![], 201);
    e.network.connected(RELAY, 201);
    assert_eq!(requests(&mut e).len(), 1);
    e.input(
        Input::Hint {
            focused_sub: None,
            visible_subs: vec![],
            page_hidden: true,
            idle: false,
            save_data: false,
        },
        301,
    );
    assert!(frames(&mut e).iter().any(|f| f[0] == "CLOSE"));
    e.network.tick(401);
    assert!(requests(&mut e).is_empty());
}

#[test]
fn a_newer_owner_record_still_replaces_the_held_one() {
    let key = generate_secret_key();
    let list = |at| {
        finalize_event(
            &EventTemplate {
                pubkey: None,
                created_at: at,
                kind: 3,
                tags: vec![],
                content: String::new(),
            },
            &key,
        )
        .expect("follow list")
    };
    let (held, newer) = (list(10), list(30));
    let mut e = Engine::new();
    e.network.configure(vec![RELAY.into()], 0);
    e.store.insert(held.clone(), Some("cache"));
    e.discover_accounts(vec![held.pubkey.clone()], vec![], 0);
    e.network.connected(RELAY, 1);
    for now in (1..80).map(|turn| turn * 200) {
        e.network.tick(now);
        for req in requests(&mut e) {
            if req[2]["kinds"] == json!([3]) {
                assert_eq!(req[2]["since"], 11);
                finish(&mut e, &req, &newer, now + 1);
                e.store.insert(newer.clone(), Some(RELAY));
            } else {
                e.network
                    .message(RELAY, &json!(["EOSE", req[1]]).to_string(), now + 1);
            }
        }
    }
    let current = e.store.replaceable(&held.pubkey, 3).expect("held list");
    assert_eq!(current.id, newer.id);
}
