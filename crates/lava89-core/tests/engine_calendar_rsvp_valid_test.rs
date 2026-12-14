#![allow(clippy::unwrap_used, clippy::expect_used)]
//! Which RSVPs and addresses count: only a canonical address of a valid
//! calendar event is answered, malformed RSVPs neither count nor hide a valid
//! one, and unrelated answers cannot crowd out the asked event's.
mod engine_review_support;
#[path = "engine_calendar_support/rsvp.rs"]
mod flow;
#[path = "engine_calendar_support/mod.rs"]
mod support;
use flow::*;
use lava89_core::engine::Engine;
use lava89_core::engine::calendar_events::rsvp;
use serde_json::json;
use support::{address, event, pk};

#[test]
fn an_answer_names_only_a_canonical_address_of_a_valid_event() {
    let mut e = Engine::new();
    let to = calendar(&mut e, "a:b");
    // A colon in the identifier is fine.
    ask(&mut e, "ok", &to, "accepted", 10_000);
    let u = unsigned(&e.drain()).expect("colon identifier");
    assert_eq!(u.kind, 31925);
    assert_eq!(rsvp::address_of(&u.tags), Some(to.as_str()));
    assert!(
        u.tags
            .iter()
            .any(|t| t[0] == "d" && t[1] == rsvp::identifier(&to))
    );
    e.accept_signature("ok".into(), None, Some("cancelled".into()), 10_001, || {});
    let _ = e.drain();
    // Other spellings of the same address, and unknown statuses, are refused.
    let upper = format!("31923:{}:a:b", pk(1).to_uppercase());
    for (req, bad, status) in [
        ("zero", format!("031923:{}:a:b", pk(1)), "accepted"),
        ("plus", format!("+31923:{}:a:b", pk(1)), "accepted"),
        ("upper", upper, "accepted"),
        ("status", to.clone(), "maybe"),
    ] {
        ask(&mut e, req, &bad, status, 10_002);
        let out = e.drain();
        assert!(unsigned(&out).is_none(), "{req}");
        assert!(error(&out).is_some(), "{req}");
    }
    // Events whose d the store reads differently never name an address.
    for (d, tags) in [
        ("missing", vec![vec!["d"], vec!["d", "missing"]]),
        ("conflict", vec![vec!["d", "conflict"], vec!["d", "other"]]),
        ("", vec![vec!["d", ""]]),
    ] {
        let mut all: Vec<&[&str]> = tags.iter().map(Vec::as_slice).collect();
        all.extend([&["start", "1781000000"][..], &["title", "x"][..]]);
        e.store.insert(event(2, 31923, &all, "", 20), None);
        let at = address(31923, 2, d);
        assert!(rsvp::event_at(&e.store, &at).is_none(), "{d:?}");
        assert!(rsvp::canonical(&at).is_none() || !d.is_empty(), "{d:?}");
        let rows = support::rows(&mut e, json!({"tag": at}));
        assert!(rows.is_empty(), "{d:?}");
    }
    let listed = support::titles(&support::rows(&mut e, json!({})));
    assert_eq!(listed, vec!["Talk"]);
}

#[test]
fn malformed_answers_do_not_count_or_hide_a_valid_one() {
    let mut e = Engine::new();
    let to = calendar(&mut e, "talk");
    let other = address(31923, 1, "other");
    let alias = format!("031923:{}:talk", pk(1));
    for ev in [
        answer(2, "x", &to, "accepted", 20),
        // A newer malformed answer by the same person does not hide it.
        event(2, 31925, &[&["a", &to], &["status", "declined"]], "", 30),
        event(
            2,
            31925,
            &[&["d"], &["a", &to], &["status", "declined"]],
            "",
            31,
        ),
        // Two events at once, two statuses at once, and an alias.
        event(
            3,
            31925,
            &[
                &["d", "y"],
                &["a", &to],
                &["a", &other],
                &["status", "accepted"],
            ],
            "",
            32,
        ),
        event(
            4,
            31925,
            &[
                &["d", "z"],
                &["a", &to],
                &["status", "accepted"],
                &["status", "declined"],
            ],
            "",
            33,
        ),
        event(
            5,
            31925,
            &[&["d", "w"], &["a", &alias], &["status", "accepted"]],
            "",
            34,
        ),
        // A repeated identical tag is still one answer.
        event(
            6,
            31925,
            &[
                &["d", "v"],
                &["a", &to],
                &["a", &to],
                &["status", "tentative"],
            ],
            "",
            35,
        ),
    ] {
        e.store.insert(ev, None);
    }
    let answers = rsvp::tally(&e.store, &to, &Default::default());
    let got: Vec<(String, &str)> = answers
        .iter()
        .map(|a| (a.pubkey.clone(), a.status.name()))
        .collect();
    assert_eq!(got, vec![(pk(6), "tentative"), (pk(2), "accepted")]);
}

#[test]
fn unrelated_answers_cannot_crowd_out_the_asked_event() {
    let mut e = Engine::new();
    let to = calendar(&mut e, "talk");
    e.store
        .insert(answer(ME, "mine", &to, "tentative", 20), None);
    e.store
        .insert(answer(2, "theirs", &to, "accepted", 21), None);
    // Newer answers to other events: more of the reader's own than its scan
    // reads, and in all nearly the store's 4000 addressable events.
    for i in 0..3_600_u64 {
        let elsewhere = address(31923, 1, &format!("e{i}"));
        let author = if i < 600 {
            ME
        } else {
            3 + u8::try_from(i % 200).unwrap()
        };
        e.store.insert(
            answer(author, &format!("d{i}"), &elsewhere, "accepted", 100 + i),
            None,
        );
    }
    let answers = rsvp::tally(&e.store, &to, &Default::default());
    assert_eq!(answers.len(), 2);
    assert_eq!(mine(&e, &to).map(|m| m.1), Some("tentative"));
}

#[test]
fn newer_events_cannot_crowd_out_an_upcoming_one_found_by_its_day() {
    let mut e = Engine::new();
    // 2026-12-17T00:00:00Z, created long before the rest: day 20439.
    let start = 1_765_929_600_u64;
    let old = event(
        2,
        31923,
        &[
            &["d", "old"],
            &["title", "Old"],
            &["start", &start.to_string()],
            &["D", &(start / 86_400).to_string()],
        ],
        "",
        5,
    );
    e.store.insert(old, None);
    for i in 0..450_u64 {
        let d = format!("n{i}");
        let tags: [&[&str]; 3] = [&["d", &d], &["title", "N"], &["start", "2026-12-20"]];
        e.store.insert(event(1, 31922, &tags, "", 100 + i), None);
    }
    let since = json!({"since": 1_765_670_400_000_u64});
    let titles = support::titles(&support::rows(&mut e, since));
    assert!(titles.iter().any(|t| t == "Old"), "{}", titles.len());
    let without = support::titles(&support::rows(&mut e, json!({})));
    assert!(!without.iter().any(|t| t == "Old"));
}
