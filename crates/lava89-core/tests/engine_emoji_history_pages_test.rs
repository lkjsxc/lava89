#![allow(clippy::expect_used)]
// Post 346760: relays answer at most 200 events per REQ, so one page of own reactions left the older ones, often
// the custom emoji, out of the picker's frequently used row. The finite read pages back to its 500-event bound.
mod engine_review_support;
use engine_review_support::{RELAY, frames_reconnecting};
use lava89_core::engine::Engine;
use lava89_protocol::{EventTemplate, NostrEvent, finalize_event, generate_secret_key};
use serde_json::{Value, json};

const URL: &str = "https://example.test/old.png";

fn reactions(total: u64, custom: u64) -> Vec<NostrEvent> {
    let key = generate_secret_key();
    (1..=total)
        .map(|at| {
            let old = at <= custom;
            finalize_event(
                &EventTemplate {
                    pubkey: None,
                    created_at: at,
                    kind: 7,
                    content: if old { ":old:".into() } else { "❤️".into() },
                    tags: if old {
                        vec![vec!["emoji".into(), "old".into(), URL.into()]]
                    } else {
                        vec![]
                    },
                },
                &key,
            )
            .expect("signed")
        })
        .collect()
}

/// A relay that, like the public ones, sends at most 200 events per REQ, newest first.
fn answer(engine: &mut Engine, store: &[NostrEvent], request: &Value, now: u64) {
    let (id, filter) = (&request[1], &request[2]);
    let until = filter["until"].as_u64().unwrap_or(u64::MAX);
    let limit = filter["limit"].as_u64().unwrap_or(200).min(200) as usize;
    let mut page: Vec<_> = store.iter().filter(|e| e.created_at <= until).collect();
    page.sort_by_key(|e| std::cmp::Reverse(e.created_at));
    for event in page.into_iter().take(limit) {
        let text = json!(["EVENT", id, event]).to_string();
        if let Some(retained) = engine.network.message(RELAY, &text, now) {
            engine.enqueue(RELAY.into(), retained);
        }
    }
    engine
        .network
        .message(RELAY, &json!(["EOSE", id]).to_string(), now);
}

/// Serves every history REQ until the read settles; returns the answer and how many pages were asked for.
fn settle(engine: &mut Engine, store: &[NostrEvent], account: &str) -> (Value, usize) {
    let mut pages = 0;
    let done = (0..40u64)
        .find_map(|step| {
            let now = 1_000_010 + step * 100;
            engine.tick(now);
            for frame in frames_reconnecting(engine, now) {
                if frame[0] == "REQ" && frame[2]["kinds"] == json!([7]) {
                    assert_eq!(frame[2]["authors"], json!([account]));
                    pages += 1;
                    answer(engine, store, &frame, now);
                }
            }
            engine.tick(now + 50);
            let answers = engine.drain_emoji_history();
            answers.into_iter().find(|answer| !answer.pending)
        })
        .expect("the history read settles");
    (serde_json::to_value(done).expect("answer"), pages)
}

#[test]
fn reactions_older_than_one_relay_page_reach_frequently_used() {
    let store = reactions(450, 50);
    let account = store[0].pubkey.clone();
    let mut engine = Engine::new();
    engine.network.configure(vec![RELAY.into()], 1_000_000);
    assert!(
        engine
            .ask_emoji_history(1, "open".into(), &account, 1_000_002)
            .pending
    );
    engine.network.connected(RELAY, 1_000_003);
    let (answer, pages) = settle(&mut engine, &store, &account);
    let picks = answer["picks"].as_array().expect("picks");
    let heart = picks.iter().find(|p| p["emoji"] == "❤️").expect("heart");
    assert_eq!(heart["n"], 400, "every newer reaction is counted");
    let old = picks
        .iter()
        .find(|p| p["emoji"] == ":old:")
        .expect("the custom emoji from the oldest page");
    assert_eq!(old["n"], 50);
    assert_eq!(old["url"], URL);
    // Two full pages, the short one with the oldest reactions, and one that adds nothing and ends the read.
    assert_eq!(pages, 4);
}

#[test]
fn the_read_stops_at_its_500_event_bound() {
    let store = reactions(700, 300);
    let account = store[0].pubkey.clone();
    let mut engine = Engine::new();
    engine.network.configure(vec![RELAY.into()], 1_000_000);
    engine.ask_emoji_history(1, "open".into(), &account, 1_000_002);
    engine.network.connected(RELAY, 1_000_003);
    let (answer, pages) = settle(&mut engine, &store, &account);
    let picks = answer["picks"].as_array().expect("picks");
    let n = |emoji: &str| {
        picks
            .iter()
            .find(|p| p["emoji"] == emoji)
            .map(|p| p["n"].clone())
    };
    // The newest 500: 400 hearts and the newest 100 of the 300 custom ones.
    assert_eq!(n("❤️"), Some(json!(400)));
    assert_eq!(n(":old:"), Some(json!(100)));
    assert_eq!(pages, 3);
}

#[test]
fn an_older_reaction_already_held_does_not_hide_the_newer_ones_between() {
    let store = reactions(450, 250);
    let account = store[0].pubkey.clone();
    let mut engine = Engine::new();
    // Held from elsewhere, for example an old thread: the oldest reaction only.
    engine.store.insert(store[0].clone(), None);
    engine.network.configure(vec![RELAY.into()], 1_000_000);
    engine.ask_emoji_history(1, "open".into(), &account, 1_000_002);
    engine.network.connected(RELAY, 1_000_003);
    let (answer, _) = settle(&mut engine, &store, &account);
    let counts: Vec<_> = answer["picks"]
        .as_array()
        .expect("picks")
        .iter()
        .map(|pick| (pick["emoji"].clone(), pick["n"].clone()))
        .collect();
    assert_eq!(
        counts,
        vec![(json!("❤️"), json!(200)), (json!(":old:"), json!(250))]
    );
}
