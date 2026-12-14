#![allow(clippy::unwrap_used, clippy::expect_used)]
//! Muted participants of a calendar event: they take no place in its capped
//! list, add nothing to its count, and no profile is asked for them.
mod engine_review_support;
#[path = "engine_calendar_support/mod.rs"]
mod support;
use lava89_core::engine::Engine;
use serde_json::{Value, json};
use support::{address, event, pk, rows};

/// An event by 1 naming people 10..90; the reader (9) mutes 10..20.
fn crowded(e: &mut Engine) -> String {
    let keys: Vec<String> = (10..90).map(pk).collect();
    let mut tags: Vec<Vec<&str>> = vec![vec!["d", "fair"], vec!["start", "1781000000"]];
    tags.extend(keys.iter().map(|k| vec!["p", k.as_str()]));
    let tags: Vec<&[&str]> = tags.iter().map(Vec::as_slice).collect();
    e.store.insert(event(1, 31923, &tags, "", 10), None);
    let muted: Vec<String> = (10..20).map(pk).collect();
    let mutes: Vec<Vec<&str>> = muted.iter().map(|k| vec!["p", k.as_str()]).collect();
    let mutes: Vec<&[&str]> = mutes.iter().map(Vec::as_slice).collect();
    e.store.insert(event(9, 10000, &mutes, "", 20), None);
    address(31923, 1, "fair")
}

#[test]
fn muted_participants_take_no_place_and_add_nothing_to_the_count() {
    let mut e = Engine::new();
    let to = crowded(&mut e);
    let row = rows(&mut e, json!({"tag": to, "account": pk(9)}))
        .pop()
        .expect("row");
    let shown: Vec<&str> = row["participants"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["author"]["pubkey"].as_str().unwrap())
        .collect();
    assert_eq!(shown.len(), 64, "{row}");
    assert!(shown.iter().all(|k| !(10..20).any(|b| pk(b) == *k)));
    assert_eq!(shown[0], pk(20));
    assert_eq!(row["people"], 70);
}

#[test]
fn no_profile_is_asked_for_a_muted_participant() {
    let mut e = Engine::new();
    let to = crowded(&mut e);
    e.network
        .configure(vec![engine_review_support::RELAY.into()], 200_000);
    let _ = rows(&mut e, json!({"tag": to, "account": pk(9)}));
    e.network.connected(engine_review_support::RELAY, 210_001);
    for t in 0..20 {
        e.tick(210_002 + t * 500);
    }
    let asked: Vec<Value> = engine_review_support::frames(&mut e)
        .into_iter()
        .filter(|f| f[0] == "REQ")
        .flat_map(|f| f.as_array().unwrap()[2..].to_vec())
        .filter(|f| f["kinds"].as_array().is_some_and(|k| k.contains(&json!(0))))
        .collect();
    let authors: Vec<String> = asked
        .iter()
        .flat_map(|f| f["authors"].as_array().cloned().unwrap_or_default())
        .filter_map(|a| a.as_str().map(str::to_owned))
        .collect();
    assert!(authors.contains(&pk(20)), "{asked:?}");
    assert!((10..20).all(|b| !authors.contains(&pk(b))), "{asked:?}");
}
