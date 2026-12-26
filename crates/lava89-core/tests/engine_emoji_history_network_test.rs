#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::{RELAY, accept, frames, frames_reconnecting, output};
use lava89_core::engine::{Engine, wire};
use lava89_protocol::{EventTemplate, UnsignedNostrEvent, finalize_event, generate_secret_key};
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
    let second = engine.ask_emoji_history(2, "two".into(), &account, 100_002);
    assert!(second.pending);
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
    // The page added a reaction, so the read asks for older ones from its oldest second; an empty page ends it.
    let early = engine.drain_emoji_history();
    assert!(early.len() == 1 && early[0].pending && early[0].picks[0].emoji == "🐈");
    let older = (100_030..102_030)
        .step_by(100)
        .find_map(|now| {
            engine.tick(now);
            let sent = frames_reconnecting(&mut engine, now);
            sent.into_iter().find(|frame| frame[0] == "REQ")
        })
        .expect("older page");
    assert_eq!(older[2]["until"], 50);
    let eose = json!(["EOSE", older[1]]).to_string();
    engine.network.message(RELAY, &eose, 102_100);
    engine.tick(102_101);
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
    let cached = engine.ask_emoji_history(3, "cached".into(), &account, 102_102);
    assert!(!cached.pending && cached.picks.len() == 1);
    assert!(frames(&mut engine).is_empty());
    let expired = engine.ask_emoji_history(3, "expired".into(), &account, 703_023);
    assert!(expired.pending);
    frames(&mut engine);
    engine.close_emoji_history(3, None, 703_024);
    engine.network.connected(RELAY, 703_025);
    engine.tick(712_025);
    assert!(frames(&mut engine).iter().all(|frame| frame[0] != "REQ"));
    assert!(engine.drain_emoji_history().is_empty());
    let other = engine.ask_emoji_history(3, "other".into(), &"a".repeat(64), 712_026);
    assert!(other.picks.is_empty());
}

#[test]
fn pending_lookup_and_waiter_bounds_and_timeout_release() {
    let mut engine = Engine::new();
    let first = format!("{:064x}", 1);
    for n in 0..57 {
        assert!(
            engine
                .ask_emoji_history(n % 32, format!("r{n}"), &first, 100_000)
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
    assert_eq!(answers.len(), 64);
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

#[test]
fn a_local_reaction_refreshes_warmed_picks_without_reopening_relay_history() {
    let mut engine = Engine::new();
    let key = generate_secret_key();
    let note = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 50,
            kind: 1,
            content: "note".into(),
            tags: vec![],
        },
        &key,
    )
    .expect("signed target");
    engine.store.insert(note.clone(), None);
    let account = &note.pubkey;
    let warmed = engine.ask_emoji_history(1, "warm".into(), account, 100_000);
    assert!(warmed.pending && warmed.picks.is_empty());
    engine.tick(108_001);
    let warmed = engine.drain_emoji_history().pop().expect("warm answer");
    assert!(!warmed.pending && warmed.picks.is_empty());
    engine.network.configure(vec![RELAY.into()], 108_002);

    let mut session = wire::Session::default();
    accept(
        &mut session,
        &mut engine,
        json!({
            "t": "act", "req": "react",
            "action": {
                "a": "publish", "as": account,
                "what": {"k": "reaction", "id": note.id, "emoji": "❤️"}
            }
        }),
        109_000,
    );
    let sign = output(&mut session, &mut engine)
        .into_iter()
        .find(|msg| msg["t"] == "sign")
        .expect("sign request");
    let unsigned: UnsignedNostrEvent =
        serde_json::from_str(sign["event"].as_str().expect("unsigned event")).expect("event shape");
    let reaction = finalize_event(
        &EventTemplate {
            pubkey: Some(unsigned.pubkey),
            created_at: unsigned.created_at,
            kind: unsigned.kind,
            content: unsigned.content,
            tags: unsigned.tags,
        },
        &key,
    )
    .expect("signed reaction");
    let id = reaction.id.clone();
    engine.accept_signature(
        sign["req"].as_str().expect("request id").into(),
        Some(reaction),
        None,
        109_001,
        || {},
    );
    assert!(engine.store.get(&id).is_none());
    engine.tick(109_025);
    engine.network.connected(RELAY, 109_025);
    let frame = frames(&mut engine)
        .into_iter()
        .find(|frame| frame[0] == "EVENT" && frame[1]["id"] == id)
        .expect("reaction sent");
    engine.publication_frame_sent(RELAY, &frame.to_string(), true, 109_025);
    engine
        .network
        .message(RELAY, &json!(["OK", id, true, ""]).to_string(), 109_026);
    engine.drain();
    assert!(engine.store.get(&id).is_some());

    let opened = engine.ask_emoji_history(1, "open".into(), account, 109_027);
    assert!(!opened.pending);
    assert_eq!(opened.refreshed_at, warmed.refreshed_at);
    assert_eq!(opened.picks.first().expect("new pick").emoji, "❤️");
}
