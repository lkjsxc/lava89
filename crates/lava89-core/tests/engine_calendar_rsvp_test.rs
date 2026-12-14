#![allow(clippy::unwrap_used, clippy::expect_used)]
//! One calendar event: participants, the RSVP tally, the reader's answer and
//! the relay filters the `calendar` source asks for.
mod engine_review_support;
#[path = "engine_calendar_support/mod.rs"]
mod support;
use lava89_core::engine::Engine;
use lava89_core::engine::calendar_events::rsvp;
use lava89_protocol::UnsignedNostrEvent;
use serde_json::{Value, json};
use support::{address, event, pk, rows};

fn answer(author: u8, d: &str, to: &str, status: &[&str], at: u64) -> lava89_protocol::NostrEvent {
    event(author, 31925, &[&["d", d], &["a", to], status], "", at)
}

#[test]
fn a_selected_event_tallies_each_persons_latest_answer() {
    let mut e = Engine::new();
    let to = address(31923, 1, "talk");
    let other = address(31923, 1, "other");
    e.store.insert(
        event(
            1,
            31923,
            &[
                &["d", "talk"],
                &["title", "Talk"],
                &["start", "1781000000"],
                &["p", &pk(2), "", "speaker"],
            ],
            "Long\ndescription",
            10,
        ),
        None,
    );
    for ev in [
        answer(2, "x", &to, &["status", "accepted"], 20),
        // A later answer under another d replaces the first.
        answer(2, "y", &to, &["status", "tentative"], 21),
        // The older label form still counts.
        answer(3, "z", &to, &["l", "declined", "status"], 22),
        answer(4, "w", &to, &["status", "accepted"], 23),
        answer(5, "v", &to, &["status", "maybe"], 24),
        answer(6, "u", &other, &["status", "accepted"], 25),
        answer(9, "t", &to, &["status", "accepted"], 26),
        // The reader mutes 4.
        event(9, 10000, &[&["p", &pk(4)]], "", 30),
    ] {
        e.store.insert(ev, None);
    }
    let found = rows(&mut e, json!({"tag": to, "account": pk(9)}));
    assert_eq!(found.len(), 1);
    let row = &found[0];
    assert_eq!(row["description"], "Long\ndescription");
    assert_eq!(row["participants"][0]["role"], "speaker");
    assert_eq!(row["rsvp"]["accepted"], 1);
    assert_eq!(row["rsvp"]["tentative"], 1);
    assert_eq!(row["rsvp"]["declined"], 1);
    assert_eq!(row["rsvp"]["answers"].as_array().unwrap().len(), 3);
    assert_eq!(row["myRsvp"], "accepted");
    // A list row carries no tally; its naddr and the plain address open the same event.
    let listed = rows(&mut e, json!({})).remove(0);
    assert!(listed.get("rsvp").is_none());
    for reference in [listed["naddr"].clone(), json!(to)] {
        let one = rows(&mut e, json!({"ref": reference}));
        assert_eq!(one.len(), 1, "{reference}");
        assert_eq!(one[0]["rsvp"]["accepted"], 2);
    }
    assert!(rows(&mut e, json!({"ref": address(30023, 1, "talk")})).is_empty());
}

#[test]
fn an_answer_names_the_event_and_replaces_the_readers_last_one() {
    let mut e = Engine::new();
    let to = address(31922, 1, "fair");
    e.store.insert(
        event(
            1,
            31922,
            &[&["d", "fair"], &["title", "Fair"], &["start", "2026-12-20"]],
            "",
            10,
        ),
        None,
    );
    let target = rsvp::event_at(&e.store, &to).unwrap();
    let tags = rsvp::tags(&target, &to, "tentative").unwrap();
    assert_eq!(tags[0][0], "d");
    assert!(tags[0][1].starts_with("rsvp-"));
    assert_eq!(
        &tags[1..],
        &[
            vec!["a".to_owned(), to.clone()],
            vec!["e".to_owned(), target.id.clone()],
            vec!["p".to_owned(), pk(1)],
            vec!["status".to_owned(), "tentative".to_owned()],
        ]
    );
    assert_eq!(rsvp::tags(&target, &to, "maybe"), Err("rejected"));
    assert!(rsvp::event_at(&e.store, &address(30023, 1, "fair")).is_none());
    // The same address gives the same d on every device.
    assert_eq!(rsvp::tags(&target, &to, "accepted").unwrap()[0], tags[0]);
    e.store.insert(
        answer(9, "elsewhere", &to, &["status", "accepted"], 500),
        None,
    );
    let mut next = UnsignedNostrEvent {
        pubkey: pk(9),
        created_at: 400,
        kind: 1,
        tags: vec![
            vec!["a".into(), to.clone()],
            vec!["status".into(), "tentative".into()],
            vec!["x".into(), "dropped".into()],
        ],
        content: "dropped".into(),
    };
    let base = rsvp::prepare(&e.store, &pk(9), &mut next).unwrap();
    assert_eq!(base, rsvp::Base::read(&e.store, &pk(9), &to).key());
    assert!(
        base.ends_with('/'),
        "nothing is held at the reader's own d yet"
    );
    assert_eq!((next.kind, next.created_at), (31925, 501));
    // Every tag but the asked address and status is made by the engine.
    assert_eq!((next.tags, next.content), (tags, String::new()));
}

fn requests(query: Value, setup: impl FnOnce(&mut Engine)) -> Vec<Value> {
    let mut e = Engine::new();
    setup(&mut e);
    e.network
        .configure(vec![engine_review_support::RELAY.into()], 200_000);
    let _ = rows(&mut e, query);
    e.network.connected(engine_review_support::RELAY, 210_001);
    for t in 0..20 {
        e.tick(210_002 + t * 500);
    }
    engine_review_support::frames(&mut e)
        .into_iter()
        .filter(|f| f[0] == "REQ")
        .flat_map(|f| f.as_array().unwrap()[2..].to_vec())
        .collect()
}

#[test]
fn relays_are_asked_for_events_upcoming_days_and_answers() {
    // 2026-12-14T00:00:00Z: day 20436.
    let global = requests(json!({"since": 1_765_670_400_000_u64}), |_| {});
    assert!(
        global
            .iter()
            .any(|f| f["kinds"] == json!([31922, 31923]) && f["limit"] == 200),
        "{global:?}"
    );
    let days = global
        .iter()
        .find(|f| f.get("#D").is_some())
        .expect("D filter");
    assert_eq!(days["kinds"], json!([31923]));
    assert_eq!(days["#D"][0], "20436");
    assert_eq!(days["#D"].as_array().unwrap().len(), 61);
    let to = address(31923, 1, "talk");
    let one = requests(json!({"tag": to}), |_| {});
    assert!(
        one.iter()
            .any(|f| f["#d"] == json!(["talk"]) && f["authors"] == json!([pk(1)])),
        "{one:?}"
    );
    assert!(
        one.iter()
            .any(|f| f["kinds"] == json!([31925]) && f["#a"] == json!([to])),
        "{one:?}"
    );
    let follows = requests(
        json!({"show": "following", "account": pk(9), "since": 1_765_670_400_000_u64}),
        |e| {
            e.store.insert(event(9, 3, &[&["p", &pk(1)]], "", 10), None);
        },
    );
    let calendar: Vec<&Value> = follows
        .iter()
        .filter(|f| {
            f["kinds"]
                .as_array()
                .is_some_and(|k| k.contains(&json!(31923)))
        })
        .collect();
    assert_eq!(calendar.len(), 2, "{follows:?}");
    assert!(
        calendar.iter().all(|f| f["authors"] == json!([pk(1)])),
        "{follows:?}"
    );
}
