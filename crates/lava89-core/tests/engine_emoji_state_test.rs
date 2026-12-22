#![allow(clippy::expect_used)]
mod engine_emoji_support;
use engine_emoji_support::{accept, open, output, signed, tag};
use lava89_core::engine::{Engine, wire};
use lava89_protocol::generate_secret_key;
use serde_json::json;

#[test]
fn limited_tracks_distinct_set_overflow_without_waiting_for_set_rows() {
    let mut engine = Engine::new();
    let mut session = wire::Session::default();
    let owner = generate_secret_key();
    let author = "a".repeat(64);
    for (at, count, limited) in [(1, 32, false), (2, 33, true), (3, 32, false)] {
        let mut tags: Vec<_> = (0..count)
            .map(|i| tag(&["a", &format!("30030:{author}:{i}")]))
            .collect();
        tags.push(tags[0].clone());
        tags.push(tag(&["a", "invalid"]));
        let list = signed(&owner, at, 10030, tags);
        let account = list.pubkey.clone();
        engine.store.insert(list, None);
        if at == 1 {
            open(&mut session, &mut engine, &account);
        }
        accept(
            &mut session,
            &mut engine,
            json!({"t":"window","sub":"emoji","anchor":"top","before":0,"after":100}),
            100_000 + at,
        );
        let out = output(&mut session, &mut engine);
        let state = out
            .iter()
            .rev()
            .find(|o| o["t"] == "state")
            .expect("limit transition");
        assert_eq!(state["state"]["limited"], limited);
        assert!(
            out.iter()
                .any(|o| o["t"] == "rows" && o["atBottom"] == false && o["rows"] == json!([]))
        );
    }
}
