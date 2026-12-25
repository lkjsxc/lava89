//! A post dated ahead cannot use up the read mark, and a deleted reply keeps the replies under it.
#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::*;
use lava89_core::engine::{Engine, wire};
use serde_json::json;

const NOW: u64 = 1_800_000_000;

/// What the Worker saves for the `seen` action.
fn read_all(e: &mut Engine, me: &str) {
    let mark = wire::notification_read_mark(e, me);
    e.seen.insert(me.into(), mark.at);
    e.notification_ties.insert(me.into(), mark.ties);
}

#[test]
fn a_notification_dated_ahead_does_not_mark_later_ones_read() {
    let me = "aa".repeat(32);
    let mention = |at| event(at, 1, "hello", vec![vec!["p".into(), me.clone()]]);
    let mut e = Engine::new();
    e.enqueue(RELAY.into(), mention(NOW - 60));
    e.enqueue(RELAY.into(), mention(NOW + 600));
    e.tick(NOW * 1000);
    assert_eq!(wire::unread_count(&e, &me), 2);
    read_all(&mut e, &me);
    assert_eq!(wire::unread_count(&e, &me), 0, "both were read");

    e.enqueue(RELAY.into(), mention(NOW + 60));
    e.tick((NOW + 60) * 1000);
    assert_eq!(wire::unread_count(&e, &me), 1, "a new mention is unread");
    read_all(&mut e, &me);
    assert_eq!(wire::unread_count(&e, &me), 0);
    // Passing the date of the early one changes nothing.
    e.tick((NOW + 700) * 1000);
    assert_eq!(wire::unread_count(&e, &me), 0);
    read_all(&mut e, &me);
    assert_eq!(wire::unread_count(&e, &me), 0);
}

#[test]
fn a_mark_already_saved_ahead_of_the_clock_stops_hiding_new_ones() {
    let me = "aa".repeat(32);
    let mention = |at| event(at, 1, "hello", vec![vec!["p".into(), me.clone()]]);
    let ahead = mention(NOW + 1_000_000);
    let mut e = Engine::new();
    e.enqueue(RELAY.into(), mention(NOW - 60));
    e.enqueue(RELAY.into(), ahead.clone());
    e.tick(NOW * 1000);
    // As an older version saved it.
    let mut saved = lava89_core::engine::accounts::Accounts::default();
    saved.seen.insert(me.clone(), (NOW + 1_000_000) * 1000);
    saved
        .notification_ties
        .insert(me.clone(), [ahead.id].into());
    saved.bound_seen(NOW * 1000);
    e.seen = saved.seen;
    e.notification_ties = saved.notification_ties;
    assert_eq!(wire::unread_count(&e, &me), 0, "what was read stays read");
    e.enqueue(RELAY.into(), mention(NOW + 60));
    e.tick((NOW + 60) * 1000);
    assert_eq!(wire::unread_count(&e, &me), 1);
}

#[test]
fn replies_under_a_deleted_reply_stay_in_the_thread() {
    let key = lava89_protocol::generate_secret_key();
    let by = |at, kind, tags: &[[&str; 4]]| {
        lava89_protocol::finalize_event(
            &lava89_protocol::EventTemplate {
                pubkey: None,
                created_at: at,
                kind,
                content: "text".into(),
                tags: tags
                    .iter()
                    .map(|tag| tag.iter().map(|v| (*v).to_owned()).collect())
                    .collect(),
            },
            &key,
        )
        .expect("signed fixture")
    };
    let root = by(1, 1, &[]);
    let r = ["e", root.id.as_str(), "", "root"];
    let first = by(2, 1, &[r]);
    let answer = by(3, 1, &[r, ["e", &first.id, "", "reply"]]);
    let deeper = by(4, 1, &[r, ["e", &answer.id, "", "reply"]]);
    let mut e = Engine::new();
    for note in [&root, &first, &answer, &deeper] {
        e.store.insert(note.clone(), None);
    }
    let mut thread = || {
        let mut s = wire::Session::default();
        let open = json!({"t":"open","sub":"t","query":{"source":"thread","id":root.id}});
        accept(&mut s, &mut e, open, NOW * 1000);
        let rows = output(&mut s, &mut e)
            .into_iter()
            .rev()
            .find(|m| m["t"] == "rows")
            .expect("rows")["rows"]
            .clone();
        let deletion = by(5, 5, &[["e", &first.id, "", ""]]);
        e.store.insert(deletion, None);
        rows
    };
    let ids = |rows: &serde_json::Value| -> Vec<String> {
        let rows = rows.as_array().expect("rows").iter();
        rows.map(|r| r["id"].as_str().expect("id").to_owned())
            .collect()
    };
    let before = thread();
    assert_eq!(ids(&before).len(), 4);
    let after = thread();
    assert_eq!(
        ids(&after),
        [&root.id, &answer.id, &deeper.id].map(Clone::clone)
    );
    assert_eq!(
        after[1]["thread"],
        json!({"role":"reply","depth":2,"parent":first.id})
    );
    assert_eq!(after[2]["thread"]["depth"], 3);
}
