#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The `calendar` source: bounded text, places, links and participants.
mod engine_review_support;
#[path = "engine_calendar_support/mod.rs"]
mod support;
use lava89_core::engine::Engine;
use serde_json::json;
use support::{event, pk, rows};

#[test]
fn fields_are_bounded_and_links_are_web_only() {
    let mut e = Engine::new();
    let long = "x".repeat(500);
    let friend = pk(2);
    e.store.insert(
        event(
            1,
            31923,
            &[
                &["d", "m"],
                &["title", "Meetup\n\tnight"],
                &["start", "1781000000"],
                &["location", "https://meet.example/room"],
                &["location", "Shibuya, Tokyo"],
                &["g", "xn76urx"],
                &["image", "javascript:alert(1)"],
                &["t", "#nostr"],
                &["t", "Nostr"],
                &["p", &friend, "", "host"],
                &["p", &friend],
                &["p", "not-a-key"],
                &["summary", &long],
            ],
            "First line\n\n\n\nSecond",
            20,
        ),
        None,
    );
    let row = rows(&mut e, json!({})).remove(0);
    assert_eq!(row["title"], "Meetup night");
    assert_eq!(
        row["locations"],
        json!([{"text":"https://meet.example/room","url":"https://meet.example/room"},{"text":"Shibuya, Tokyo"}])
    );
    assert!(row["geo"]["lat"].as_f64().unwrap() > 35.0);
    assert!(row.get("image").is_none());
    assert_eq!(row["hashtags"], json!(["nostr"]));
    assert_eq!(row["people"], 1);
    assert!(row["blurb"].as_str().unwrap().chars().count() <= 201);
}
