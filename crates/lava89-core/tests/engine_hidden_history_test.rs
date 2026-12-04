#![allow(clippy::expect_used)]
mod engine_review_support;

use engine_review_support::{accept, event, output};
use lava89_core::engine::{Engine, wire::Session};
use serde_json::{Value, json};

#[test]
fn warm_hidden_home_uses_its_ordinary_preview_on_open_and_on_return_from_a_moment() {
    let now = 1_800_000_000_000;
    let old = event(now / 1000 - 365 * 86_400, 1, "retained history", vec![]);
    let mut engine = Engine::new();
    let mut session = Session::default();
    engine.store.insert(old.clone(), None);
    let open = json!({"t":"open", "sub":"home", "visible":false,
        "query":{"source":"home","account":old.pubkey,"privateLists":true}});
    let mut ask = |input: Value| {
        accept(&mut session, &mut engine, input, now);
        output(&mut session, &mut engine)
            .into_iter()
            .find(|m| m["t"] == "rows" && m["sub"] == "home")
            .and_then(|m| m["rows"].as_array().cloned())
    };
    assert_eq!(ask(open), Some(vec![]));
    let window =
        |anchor: Value| json!({"t":"window","sub":"home","anchor":anchor,"before":5,"after":5});
    let moment = ask(window(json!({"at":old.created_at * 1000}))).unwrap_or_default();
    assert!(moment.iter().any(|r| r["key"] == old.id));
    assert_eq!(ask(window(json!("top"))), Some(vec![]));
}

#[test]
fn truncated_restore_keeps_the_admitted_keys_seekable_with_an_open_end() {
    let now = 1_800_000_000_000;
    let head = event(now / 1000 - 3, 1, "retained head", vec![]);
    let old = event(now / 1000 - 2 * 86_400, 1, "unknown tail", vec![]);
    let mut engine = Engine::new();
    let mut session = Session::default();
    engine.store.insert(head.clone(), None);
    engine.store.insert(old, None);
    engine.cached_history_complete = false;
    accept(
        &mut session,
        &mut engine,
        json!({"t":"open","sub":"s","query":{"source":"global","account":head.pubkey}}),
        now,
    );
    let _ = output(&mut session, &mut engine);
    let data = (0..10)
        .flat_map(|i| session.timeline_tick(&engine, now + 25 * i))
        .map(|m| serde_json::to_value(m).expect("timeline"))
        .filter(|m| {
            m["timeline"]["months"]
                .as_array()
                .is_some_and(|bands| !bands.is_empty())
        })
        .last()
        .expect("retained timeline");
    assert_eq!(data["timeline"]["older"], true);
    assert_eq!(data["timeline"]["months"][0]["count"], 1);
    let anchor = json!({"month":data["timeline"]["months"][0]["at"],"offset":0});
    accept(
        &mut session,
        &mut engine,
        json!({"t":"window","sub":"s","anchor":anchor,"before":0,"after":1}),
        now + 300,
    );
    assert!(
        output(&mut session, &mut engine)
            .iter()
            .any(|m| m["t"] == "rows" && m["rows"][0]["key"] == head.id && m["atBottom"] == false)
    );
}
