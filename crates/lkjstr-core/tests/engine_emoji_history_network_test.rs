#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::{RELAY, frames};
use lkjstr_core::engine::{Engine, wire};
use lkjstr_protocol::{EventTemplate, finalize_event, generate_secret_key};
use serde_json::json;

#[test]
fn finite_read_is_shared_verified_cancelled_and_cached_per_account() {
    let mut engine = Engine::new();
    engine.network.configure(vec![RELAY.into()], 100_000);
    let key = generate_secret_key();
    let event = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 50,
            kind: 7,
            content: "🐈".into(),
            tags: vec![],
        },
        &key,
    )
    .expect("signed");
    let account = event.pubkey.clone();
    let first = engine.ask_emoji_history(1, "one".into(), &account, 100_001);
    assert!(first.picks.is_empty() && first.pending);
    assert!(
        engine
            .ask_emoji_history(2, "two".into(), &account, 100_002)
            .pending
    );
    engine.network.connected(RELAY, 100_003);
    engine.tick(100_010);
    let request = frames(&mut engine)
        .into_iter()
        .find(|frame| frame[0] == "REQ")
        .expect("request");
    assert_eq!(request[2]["authors"], json!([account]));
    assert_eq!(request[2]["kinds"], json!([7]));
    assert!(request[2]["limit"].as_u64().expect("limit") <= 500);
    assert_eq!(request[2]["until"], 100);
    let retained = engine
        .network
        .message(
            RELAY,
            &json!(["EVENT", request[1], event]).to_string(),
            100_020,
        )
        .expect("event");
    engine.enqueue(RELAY.into(), retained);
    engine
        .network
        .message(RELAY, &json!(["EOSE", request[1]]).to_string(), 100_020);
    assert!(engine.drain_emoji_history().is_empty());
    engine.close_emoji_history(1, Some("one"), 100_021);
    engine.tick(100_022);
    let answers = engine.drain_emoji_history();
    assert_eq!(answers.len(), 1);
    assert_eq!(answers[0].client, 2);
    let value = serde_json::to_value(wire::Output::EmojiHistory(
        answers.into_iter().next().expect("answer"),
    ))
    .expect("wire");
    assert_eq!(value["t"], "emoji.history");
    assert_eq!(value["picks"][0]["emoji"], "🐈");
    assert!(value.get("client").is_none());
    assert!(!value["pending"].as_bool().expect("settled"));
    assert!(frames(&mut engine).iter().any(|frame| frame[0] == "CLOSE"));
    let cached = engine.ask_emoji_history(3, "cached".into(), &account, 100_023);
    assert!(!cached.pending && cached.picks.len() == 1);
    assert!(frames(&mut engine).is_empty());
    assert!(
        engine
            .ask_emoji_history(3, "expired".into(), &account, 700_023)
            .pending
    );
    frames(&mut engine);
    engine.close_emoji_history(3, None, 700_024);
    engine.network.connected(RELAY, 700_025);
    engine.tick(709_025);
    assert!(frames(&mut engine).iter().all(|frame| frame[0] != "REQ"));
    assert!(engine.drain_emoji_history().is_empty());
    assert!(
        engine
            .ask_emoji_history(3, "other".into(), &"a".repeat(64), 709_026)
            .picks
            .is_empty()
    );
}

#[test]
fn pending_lookup_and_waiter_bounds_and_timeout_release() {
    let mut engine = Engine::new();
    let first = format!("{:064x}", 1);
    for n in 0..8 {
        assert!(
            engine
                .ask_emoji_history(n, format!("r{n}"), &first, 100_000)
                .pending
        );
    }
    assert!(
        !engine
            .ask_emoji_history(9, "overflow".into(), &first, 100_000)
            .pending
    );
    for n in 2..=8 {
        assert!(
            engine
                .ask_emoji_history(0, format!("a{n}"), &format!("{n:064x}"), 100_000)
                .pending
        );
    }
    assert!(
        !engine
            .ask_emoji_history(0, "too-many".into(), &format!("{:064x}", 9), 100_000)
            .pending
    );
    engine.tick(108_001);
    let answers = engine.drain_emoji_history();
    assert_eq!(answers.len(), 15);
    assert!(answers.iter().all(|answer| !answer.pending));
    assert!(
        engine
            .ask_emoji_history(0, "available".into(), &format!("{:064x}", 9), 108_002)
            .pending
    );
}

#[test]
fn cache_holds_32_accounts_and_evicts_the_oldest_refresh() {
    let mut engine = Engine::new();
    for n in 1..=33 {
        let now = n * 10_000;
        let account = format!("{n:064x}");
        assert!(
            engine
                .ask_emoji_history(1, "read".into(), &account, now)
                .pending
        );
        engine.tick(now + 8_001);
        assert_eq!(engine.drain_emoji_history().len(), 1);
    }
    assert!(
        !engine
            .ask_emoji_history(1, "newest".into(), &format!("{:064x}", 33), 340_000)
            .pending
    );
    assert!(
        engine
            .ask_emoji_history(1, "evicted".into(), &format!("{:064x}", 1), 340_001)
            .pending
    );
    assert!(
        !engine
            .ask_emoji_history(1, "next".into(), &format!("{:064x}", 2), 340_002)
            .pending
    );
}
