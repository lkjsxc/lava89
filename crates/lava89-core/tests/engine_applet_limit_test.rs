#![allow(clippy::unwrap_used, clippy::expect_used)]
//! A finite napplet read returns at most each filter's newest `limit` cached events.
mod engine_live_support;
use engine_live_support::*;
use lava89_core::engine::Engine;
use serde_json::{Value, json};

fn contents(filters: Value, finite: bool) -> Vec<String> {
    let mut e = Engine::new();
    for i in 0..12 {
        let kind = if i % 4 == 0 { 30023 } else { 1 };
        let tags = vec![tag(&["d", &i.to_string()])];
        e.store
            .insert(event(1, kind, tags, &i.to_string(), SEC - 100 + i), None);
    }
    rows(
        &mut e,
        json!({"source":"custom","applet":{"filters":filters,"events":true,"finite":finite}}),
    )
    .iter()
    .map(|r| r["event"]["content"].as_str().unwrap().to_owned())
    .collect()
}

#[test]
fn finite_applet_reads_keep_each_filters_newest_limit() {
    assert_eq!(
        contents(json!([{"kinds":[1],"limit":2}]), true),
        ["11", "10"]
    );
    assert_eq!(
        contents(
            json!([{"kinds":[1],"limit":1},{"kinds":[30023],"limit":2}]),
            true
        ),
        ["11", "8", "4"]
    );
    // Live windows keep admitting rows past the initial page.
    assert_eq!(contents(json!([{"kinds":[1],"limit":2}]), false).len(), 9);
}
