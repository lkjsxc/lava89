#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The reader's RSVP through signing and relays: the store keeps a new answer
//! only after a relay accepts it, one answer per account and address is in
//! hand at a time, and a signed answer must still follow the one it replaces.
mod engine_review_support;
#[path = "engine_calendar_support/rsvp.rs"]
mod flow;
#[path = "engine_calendar_support/mod.rs"]
mod support;
use engine_review_support::{RELAY, frames};
use flow::*;
use lava89_core::engine::Engine;
use serde_json::json;

#[test]
fn an_accepted_answer_replaces_the_old_one_only_once_a_relay_takes_it() {
    let mut e = Engine::new();
    relay(&mut e);
    let to = calendar(&mut e, "talk");
    let old = answer(ME, "elsewhere", &to, "accepted", 500);
    e.store.insert(old.clone(), None);
    ask(&mut e, "r", &to, "declined", 10_000);
    let (acc, sent) = signed(&mut e, "r", 10_001);
    assert!(acc.is_empty(), "{acc:?}");
    assert_eq!(sent.created_at, 501, "follows the old answer");
    // Not stored yet: the old answer still stands while relays decide.
    assert_eq!(mine(&e, &to), Some((old.id.clone(), "accepted")));
    let out = frames(&mut e);
    assert!(
        out.iter().any(|f| f[0] == "EVENT" && f[1]["id"] == sent.id),
        "{out:?}"
    );
    e.network
        .message(RELAY, &json!(["OK", sent.id, true, ""]).to_string(), 10_100);
    let done = settle(&mut e, 10_100, 5, 100);
    assert_eq!(result(&done), Some((None, vec!["accepted".into()])));
    assert_eq!(mine(&e, &to), Some((sent.id.clone(), "declined")));
    // The next answer is free to go.
    ask(&mut e, "r2", &to, "tentative", 11_000);
    assert!(unsigned(&e.drain()).is_some());
}

#[test]
fn a_refused_unrouted_or_silent_answer_leaves_the_old_one_standing() {
    for case in ["signer", "no-route", "rejected", "timeout"] {
        let mut e = Engine::new();
        if case != "no-route" {
            relay(&mut e);
        }
        let to = calendar(&mut e, "talk");
        let old = answer(ME, "elsewhere", &to, "accepted", 500);
        e.store.insert(old.clone(), None);
        ask(&mut e, "r", &to, "declined", 10_000);
        if case == "signer" {
            let _ = e.drain();
            e.accept_signature("r".into(), None, Some("refused".into()), 10_001, || {});
            assert_eq!(error(&e.drain()).as_deref(), Some("signer-rejected"));
        } else {
            let (mut done, sent) = signed(&mut e, "r", 10_001);
            let _ = frames(&mut e);
            if case == "rejected" {
                e.network.message(
                    RELAY,
                    &json!(["OK", sent.id, false, "blocked: no"]).to_string(),
                    10_100,
                );
            }
            done.extend(settle(&mut e, 10_100, 40, 1_000));
            let (code, states) = result(&done).expect(case);
            match case {
                "no-route" => assert!(code.is_some() && states.is_empty(), "{case}"),
                "rejected" => assert_eq!(states, vec!["rejected".to_owned()], "{case}"),
                _ => assert_eq!(states, vec!["timeout".to_owned()], "{case}"),
            }
            if case == "timeout" {
                // A relay that kept it silently serves it later; that copy counts.
                assert_eq!(mine(&e, &to), Some((old.id.clone(), "accepted")));
                e.store.insert(sent.clone(), Some(RELAY));
                assert_eq!(mine(&e, &to), Some((sent.id.clone(), "declined")));
                continue;
            }
        }
        assert_eq!(mine(&e, &to), Some((old.id.clone(), "accepted")), "{case}");
        // Every ending releases the address.
        ask(&mut e, "again", &to, "tentative", 60_000);
        assert!(unsigned(&e.drain()).is_some(), "{case}");
    }
}

#[test]
fn one_answer_per_address_is_in_hand_and_a_stale_one_is_refused() {
    let mut e = Engine::new();
    relay(&mut e);
    let to = calendar(&mut e, "talk");
    let other = calendar(&mut e, "other");
    ask(&mut e, "a", &to, "accepted", 10_000);
    let first = unsigned(&e.drain()).expect("first signs");
    // A second answer to the same address waits; another address does not.
    ask(&mut e, "b", &to, "declined", 10_001);
    assert_eq!(error(&e.drain()).as_deref(), Some("rsvp-pending"));
    ask(&mut e, "c", &other, "declined", 10_002);
    assert!(unsigned(&e.drain()).is_some());
    // An answer from another device lands while the first is with the signer.
    let elsewhere = answer(ME, "phone", &to, "tentative", first.created_at);
    e.store.insert(elsewhere.clone(), None);
    e.accept_signature("a".into(), Some(sign(&first)), None, 10_003, || {});
    assert_eq!(error(&e.drain()).as_deref(), Some("stale-rsvp"));
    assert_eq!(mine(&e, &to), Some((elsewhere.id.clone(), "tentative")));
    // The refusal released the address; the next answer follows the newer one.
    ask(&mut e, "d", &to, "accepted", 10_004);
    let next = unsigned(&e.drain()).expect("signs again");
    assert_eq!(next.created_at, elsewhere.created_at + 1);
    // A cancelled signature releases it too.
    e.accept_signature("d".into(), None, Some("cancelled".into()), 10_005, || {});
    let _ = e.drain();
    ask(&mut e, "e", &to, "accepted", 10_006);
    assert!(unsigned(&e.drain()).is_some());
}
