//! Reposts of old notes on the time rail: rows, positions and jumps read the repost's time.
#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::{accept, event, output};
use lava89_core::engine::{Engine, wire::Session};
use serde_json::{Value, json};
const NOW: u64 = 1_800_000_000_000;
fn timeline(s: &mut Session, e: &Engine) -> Value {
    let mut result = Value::Null;
    for i in 0..100 {
        for out in s.timeline_tick(e, NOW + i * 25) {
            result = serde_json::to_value(out).expect("timeline")["timeline"].clone();
        }
    }
    result
}
fn rows(out: &[Value]) -> Vec<Value> {
    out.iter()
        .rev()
        .find(|r| r["t"] == "rows")
        .and_then(|r| r["rows"].as_array().cloned())
        .expect("rows")
}
/// A followed author's notes around their repost of a much older note by someone else.
fn reposting() -> (Engine, String, String, [String; 4]) {
    use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};
    let mut e = Engine::new();
    let key = generate_secret_key();
    let by = |created_at: u64, kind: u64, tags: Vec<Vec<String>>| {
        let template = EventTemplate {
            pubkey: None,
            created_at,
            kind,
            content: "note".into(),
            tags,
        };
        finalize_event(&template, &key).expect("fixture")
    };
    let old = event(1_500_000_000, 1, "old original", vec![]);
    let newest = by(1_700_000_000, 1, vec![]);
    let repost = by(
        1_699_500_000,
        6,
        vec![
            vec!["e".into(), old.id.clone(), "ws://127.0.0.1:1".into()],
            vec!["p".into(), old.pubkey.clone()],
        ],
    );
    let middle = by(1_699_000_000, 1, vec![]);
    let last = by(1_698_000_000, 1, vec![]);
    let p = vec![vec!["p".to_string(), newest.pubkey.clone()]];
    let follows = event(1_760_000_000, 3, "", p);
    for ev in [&old, &newest, &repost, &middle, &last, &follows] {
        e.store.insert(ev.clone(), None);
    }
    let order = [newest.id, old.id, middle.id, last.id];
    (e, follows.pubkey, newest.pubkey, order)
}
#[test]
fn a_repost_of_an_old_note_keeps_its_repost_place_in_rows_and_on_the_rail() {
    let (mut e, account, author, order) = reposting();
    for query in [
        json!({"source":"home","account":account}),
        json!({"source":"home","account":account,"notifications":true}),
        json!({"source":"profile","pubkey":author}),
    ] {
        let mut s = Session::default();
        accept(
            &mut s,
            &mut e,
            json!({"t":"open","sub":"s","query":query}),
            0,
        );
        accept(
            &mut s,
            &mut e,
            json!({"t":"window","sub":"s","anchor":"top","before":0,"after":9}),
            0,
        );
        let shown: Vec<_> = rows(&output(&mut s, &mut e))
            .into_iter()
            .filter(|row| row["kind"] == "note")
            .map(|row| row["key"].clone())
            .collect();
        assert_eq!(shown, order, "{query}");
        let data = timeline(&mut s, &e);
        assert_eq!(data["supported"], true, "{query}");
        // No month for the original's own year: the rail holds the two months the rows span.
        assert_eq!(data["months"].as_array().map(Vec::len), Some(2), "{data}");
        let places: Vec<_> = data["positions"]
            .as_array()
            .expect("positions")
            .iter()
            .map(|p| (p["key"].clone(), p["offset"].clone(), p["at"].clone()))
            .collect();
        assert_eq!(
            places[1],
            (json!(order[1]), json!(1), json!(1_699_500_000_000u64))
        );
        assert_eq!(
            places.iter().map(|p| p.0.clone()).collect::<Vec<_>>(),
            order
        );
        // A rail jump to the repost's ordinal lands on the reposted note.
        accept(
            &mut s,
            &mut e,
            json!({"t":"window","sub":"s","anchor":{"month":data["months"][0]["at"],"offset":1},"before":0,"after":1}),
            0,
        );
        let landed = rows(&output(&mut s, &mut e));
        let landed = landed
            .iter()
            .find(|row| row["kind"] == "note")
            .expect("row");
        assert_eq!(landed["key"], order[1], "{query}");
    }
}
