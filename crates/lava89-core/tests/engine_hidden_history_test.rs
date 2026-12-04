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
