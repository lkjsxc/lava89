#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The `calendar` source: NIP-52 parsing, scopes, mutes, deletion and revisions.
mod engine_review_support;
#[path = "engine_calendar_support/mod.rs"]
mod support;
use lava89_core::engine::Engine;
use lava89_core::engine::calendar_events::parse::{civil, date};
use serde_json::json;
use support::{address, event, pk, rows, titles};

#[test]
fn dates_are_checked_and_round_trip() {
    assert_eq!(date("1970-01-01"), Some(0));
    assert_eq!(date("2024-02-29").map(civil).as_deref(), Some("2024-02-29"));
    assert_eq!(civil(date("2026-12-14").unwrap()), "2026-12-14");
    for bad in [
        "2026-02-29",
        "2026-13-01",
        "2026-00-10",
        "2026-1-01",
        "20261214",
        "",
        "2026-12-3x",
        "0000-01-01",
    ] {
        assert_eq!(date(bad), None, "{bad}");
    }
    assert_eq!(date("2100-02-29"), None);
    assert_eq!(date("2000-02-29").map(civil).as_deref(), Some("2000-02-29"));
}

#[test]
fn schedules_are_normalized_and_bad_events_are_left_out() {
    let mut e = Engine::new();
    for ev in [
        // Date-based, end exclusive and after start.
        event(
            1,
            31922,
            &[
                &["d", "a"],
                &["title", "Fair"],
                &["start", "2026-12-20"],
                &["end", "2026-12-22"],
            ],
            "",
            10,
        ),
        // An end before the start is dropped; the event stays one day.
        event(
            1,
            31922,
            &[
                &["d", "b"],
                &["name", "Legacy name"],
                &["start", "2026-12-21"],
                &["end", "2026-12-01"],
            ],
            "",
            11,
        ),
        // Time-based with zones; the same end zone is not repeated.
        event(
            1,
            31923,
            &[
                &["d", "c"],
                &["title", "Call"],
                &["start", "1781000000"],
                &["end", "1781003600"],
                &["start_tzid", "Asia/Tokyo"],
                &["end_tzid", "Asia/Tokyo"],
            ],
            "",
            12,
        ),
        // A malformed end and a malformed zone are dropped.
        event(
            1,
            31923,
            &[
                &["d", "d"],
                &["title", "Open"],
                &["start", "1781000100"],
                &["end", "soon"],
                &["start_tzid", "<b>"],
            ],
            "",
            13,
        ),
        // Not rows: no start, an impossible date, a non-numeric time, no d.
        event(1, 31922, &[&["d", "e"], &["title", "No start"]], "", 14),
        event(
            1,
            31922,
            &[&["d", "f"], &["title", "Feb 30"], &["start", "2026-02-30"]],
            "",
            15,
        ),
        event(
            1,
            31923,
            &[&["d", "g"], &["title", "Words"], &["start", "tomorrow"]],
            "",
            16,
        ),
        event(
            1,
            31923,
            &[&["title", "No d"], &["start", "1781000000"]],
            "",
            17,
        ),
    ] {
        e.store.insert(ev, None);
    }
    let rows = rows(&mut e, json!({}));
    assert_eq!(titles(&rows), ["Call", "Open", "Fair", "Legacy name"]);
    let by = |t: &str| rows.iter().find(|r| r["title"] == t).unwrap().clone();
    assert_eq!(
        by("Fair")["schedule"],
        json!({"k":"date","start":"2026-12-20","end":"2026-12-22"})
    );
    assert_eq!(
        by("Legacy name")["schedule"],
        json!({"k":"date","start":"2026-12-21"})
    );
    assert_eq!(
        by("Call")["schedule"],
        json!({"k":"time","start":1_781_000_000_000_u64,"end":1_781_003_600_000_u64,"startTz":"Asia/Tokyo"})
    );
    assert_eq!(
        by("Open")["schedule"],
        json!({"k":"time","start":1_781_000_100_000_u64})
    );
    assert_eq!(by("Fair")["address"], address(31922, 1, "a"));
    assert!(by("Fair")["naddr"].as_str().unwrap().starts_with("naddr1"));
}

#[test]
fn latest_revision_wins_and_deleted_or_muted_events_are_gone() {
    let mut e = Engine::new();
    let start = &["start", "2026-12-24"][..];
    e.store.insert(
        event(1, 31922, &[&["d", "x"], &["title", "Old"], start], "", 10),
        None,
    );
    e.store.insert(
        event(1, 31922, &[&["d", "x"], &["title", "New"], start], "", 20),
        None,
    );
    e.store.insert(
        event(1, 31922, &[&["d", "x"], &["title", "Older"], start], "", 5),
        None,
    );
    e.store.insert(
        event(
            1,
            31922,
            &[&["d", "gone"], &["title", "Gone"], start],
            "",
            10,
        ),
        None,
    );
    e.store.insert(
        event(3, 31922, &[&["d", "y"], &["title", "Muted"], start], "", 10),
        None,
    );
    let gone = address(31922, 1, "gone");
    e.store.insert(event(1, 5, &[&["a", &gone]], "", 30), None);
    let me = json!({"account": pk(9)});
    let mut both = titles(&rows(&mut e, me.clone()));
    both.sort();
    assert_eq!(both, ["Muted", "New"]);
    e.store
        .insert(event(9, 10000, &[&["p", &pk(3)]], "", 40), None);
    assert_eq!(titles(&rows(&mut e, me)), ["New"]);
}

#[test]
fn following_keeps_events_by_follows() {
    let mut e = Engine::new();
    let start = &["start", "2026-12-24"][..];
    e.store.insert(
        event(
            1,
            31922,
            &[&["d", "a"], &["title", "Friend"], start],
            "",
            10,
        ),
        None,
    );
    e.store.insert(
        event(
            2,
            31922,
            &[&["d", "b"], &["title", "Stranger"], start],
            "",
            10,
        ),
        None,
    );
    e.store.insert(
        event(9, 31922, &[&["d", "c"], &["title", "Mine"], start], "", 10),
        None,
    );
    e.store.insert(event(9, 3, &[&["p", &pk(1)]], "", 10), None);
    let following = json!({"account": pk(9), "show": "following"});
    assert_eq!(titles(&rows(&mut e, following)), ["Friend"]);
    let all = rows(&mut e, json!({"account": pk(9)}));
    assert_eq!(all.len(), 3);
    assert_eq!(all.iter().filter(|r| r["mine"] == true).count(), 1);
    assert!(rows(&mut e, json!({"show": "following"})).is_empty());
}
