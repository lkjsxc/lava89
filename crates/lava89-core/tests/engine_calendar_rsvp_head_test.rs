#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The reader's RSVP against what the store holds at its own `d`: a malformed
//! or future revision there still dates the new answer, a change there while
//! signing makes it stale, and an accepted answer that a newer revision beat
//! fails as superseded, while one already stored from an echo succeeds. Only
//! `calendar-rsvp` makes kind 31925.
mod engine_review_support;
#[path = "engine_calendar_support/rsvp.rs"]
mod flow;
#[path = "engine_calendar_support/mod.rs"]
mod support;
use engine_review_support::{RELAY, frames};
use flow::*;
use lava89_core::engine::Engine;
use lava89_core::engine::calendar_events::rsvp;
use lava89_core::engine::protocol::{Action, Input};
use lava89_protocol::NostrEvent;
use serde_json::json;
use support::{event, pk};

/// Send `sent`'s acceptance and settle; the action's error and delivery states.
fn accepted(e: &mut Engine, sent: &NostrEvent) -> (Option<String>, Vec<String>) {
    e.network
        .message(RELAY, &json!(["OK", sent.id, true, ""]).to_string(), 10_100);
    result(&settle(e, 10_100, 5, 100)).expect("settles")
}
fn head(e: &Engine, to: &str) -> Option<String> {
    rsvp::head(&e.store, &pk(ME), to).map(|ev| ev.id.clone())
}
/// A signed and sent answer, `declined`, after `old` (at 500) under another `d`.
fn sending(e: &mut Engine, to: &str) -> NostrEvent {
    e.store
        .insert(answer(ME, "elsewhere", to, "accepted", 500), None);
    ask(e, "r", to, "declined", 10_000);
    let (acc, sent) = signed(e, "r", 10_001);
    assert!(acc.is_empty(), "{acc:?}");
    let _ = frames(e);
    sent
}

#[test]
fn a_malformed_future_revision_at_the_own_d_still_dates_the_answer() {
    let mut e = Engine::new();
    relay(&mut e);
    let to = calendar(&mut e, "talk");
    let d = rsvp::identifier(&to);
    let legacy = answer(ME, "elsewhere", &to, "accepted", 500);
    e.store.insert(legacy.clone(), None);
    let broken = answer(ME, &d, &to, "maybe", 90_000);
    e.store.insert(broken.clone(), None);
    assert_eq!(mine(&e, &to), Some((legacy.id.clone(), "accepted")));
    assert_eq!(head(&e, &to), Some(broken.id.clone()));
    ask(&mut e, "r", &to, "declined", 10_000);
    let (_, sent) = signed(&mut e, "r", 10_001);
    assert_eq!(sent.created_at, 90_001, "after the newest of both");
    let _ = frames(&mut e);
    assert_eq!(accepted(&mut e, &sent), (None, vec!["accepted".into()]));
    assert_eq!(mine(&e, &to), Some((sent.id.clone(), "declined")));
    assert_eq!(head(&e, &to), Some(sent.id.clone()));
}

#[test]
fn a_change_at_the_own_d_while_signing_makes_the_answer_stale() {
    let mut e = Engine::new();
    relay(&mut e);
    let to = calendar(&mut e, "talk");
    ask(&mut e, "r", &to, "accepted", 10_000);
    let u = unsigned(&e.drain()).expect("signs");
    // Malformed and older than the answer, yet a change to what it was built on.
    let d = rsvp::identifier(&to);
    e.store.insert(answer(ME, &d, &to, "maybe", 400), None);
    e.accept_signature("r".into(), Some(sign(&u)), None, 10_001, || {});
    assert_eq!(error(&e.drain()).as_deref(), Some("stale-rsvp"));
    assert_eq!(mine(&e, &to), None);
}

#[test]
fn an_accepted_answer_beaten_while_sending_is_superseded() {
    for at_own_d in [true, false] {
        let mut e = Engine::new();
        relay(&mut e);
        let to = calendar(&mut e, "talk");
        let sent = sending(&mut e, &to);
        // Another device's newer answer reaches the store before the relay's OK.
        let d = if at_own_d {
            rsvp::identifier(&to)
        } else {
            "phone".into()
        };
        let newer = answer(ME, &d, &to, "tentative", sent.created_at + 5);
        e.store.insert(newer.clone(), Some(RELAY));
        let (code, states) = accepted(&mut e, &sent);
        assert_eq!(code.as_deref(), Some("superseded-rsvp"), "{at_own_d}");
        assert_eq!(states, vec!["accepted".to_owned()], "delivery kept");
        assert_eq!(mine(&e, &to), Some((newer.id.clone(), "tentative")));
    }
}

#[test]
fn an_equal_time_revision_with_a_lower_id_wins_and_an_echo_succeeds() {
    let mut e = Engine::new();
    relay(&mut e);
    let to = calendar(&mut e, "talk");
    let sent = sending(&mut e, &to);
    let d = rsvp::identifier(&to);
    let tie = (0..64)
        .map(|n| {
            event(
                ME,
                31925,
                &[&["d", &d], &["a", &to], &["status", "tentative"]],
                &n.to_string(),
                sent.created_at,
            )
        })
        .find(|t| t.id < sent.id)
        .expect("a lower id");
    e.store.insert(tie.clone(), Some(RELAY));
    let (code, _) = accepted(&mut e, &sent);
    assert_eq!(code.as_deref(), Some("superseded-rsvp"));
    assert_eq!(head(&e, &to), Some(tie.id.clone()));

    // The relay's echo of the answer itself, stored before its OK, is a success.
    let mut e = Engine::new();
    relay(&mut e);
    let to = calendar(&mut e, "talk");
    let sent = sending(&mut e, &to);
    e.store.insert(sent.clone(), Some(RELAY));
    assert_eq!(accepted(&mut e, &sent), (None, vec!["accepted".into()]));
    assert_eq!(mine(&e, &to), Some((sent.id.clone(), "declined")));
}

#[test]
fn many_newer_malformed_answers_do_not_hide_an_older_valid_one() {
    let mut e = Engine::new();
    let to = calendar(&mut e, "talk");
    let valid = answer(ME, "first", &to, "accepted", 100);
    e.store.insert(valid.clone(), None);
    for n in 0..600 {
        e.store
            .insert(answer(ME, &format!("bad-{n}"), &to, "maybe", 200 + n), None);
    }
    assert_eq!(mine(&e, &to), Some((valid.id.clone(), "accepted")));
}

#[test]
fn a_raw_applet_rsvp_is_refused_before_signing() {
    let mut e = Engine::new();
    relay(&mut e);
    let to = calendar(&mut e, "talk");
    for tags in [
        vec![
            vec!["d".to_owned(), rsvp::identifier(&to)],
            vec!["a".to_owned(), to.clone()],
            vec!["status".to_owned(), "accepted".to_owned()],
        ],
        vec![
            vec!["d".to_owned(), "x".to_owned()],
            vec!["a".to_owned(), "31923:nope:talk".to_owned()],
        ],
    ] {
        e.input(
            Input::Action {
                req: "raw".into(),
                account: pk(ME),
                action: Action::Publish {
                    kind: "applet:31925".into(),
                    content: "hi".into(),
                    target: None,
                    tags,
                },
            },
            10_000,
        );
        let out = e.drain();
        assert!(unsigned(&out).is_none(), "{out:?}");
        assert_eq!(error(&out).as_deref(), Some("unsupported-publication"));
    }
    // It does not hold the address: the typed answer still goes.
    ask(&mut e, "typed", &to, "accepted", 10_001);
    assert!(unsigned(&e.drain()).is_some());
}
