#![allow(clippy::expect_used, clippy::panic)]
//! Duet 52 item 1, continued: freshness across three writers, a read already in flight before the edit, and a
//! relay slot held by a live feed.
#[path = "list_fresh/support.rs"]
mod fresh;
#[path = "engine_pins/support.rs"]
mod support;
use fresh::*;
use lava89_core::engine::{Engine, protocol};
use serde_json::json;
use support::{NOW, configure, event};

#[test]
fn of_three_writers_two_fast_stale_answers_never_sign_before_the_third_answers() {
    const THIRD: &str = "wss://third-pins.test/";
    let cached = event(1, 3, 900, "", vec![p(2)]);
    let newer = event(1, 3, 950, "", vec![p(2), p(3)]); // another device's follow, on THIRD only
    let mut e = Engine::new();
    configure(&mut e, &[FAST, SLOW, THIRD]);
    e.store.insert(cached.clone(), None);
    e.drain();
    e.input(
        protocol::Input::Action {
            req: "edit".into(),
            account: cached.pubkey.clone(),
            action: protocol::Action::Follow {
                pubkey: pk(4),
                value: true,
            },
        },
        NOW + 10,
    );
    for relay in [FAST, SLOW, THIRD] {
        e.network.connected(relay, NOW + 11);
    }
    e.tick(NOW + 100);
    assert!(signed(&e.drain()).is_none());
    let frames = sent(&mut e);
    let (fast, slow) = (
        read(&frames, FAST, 3).clone(),
        read(&frames, SLOW, 3).clone(),
    );
    read(&frames, THIRD, 3); // asked too; its first answer comes only after the read timed out
    answer(&mut e, FAST, &fast, Some(&cached), NOW + 200);
    answer(&mut e, SLOW, &slow, None, NOW + 300); // the same 900 copy, already held
    for at in [NOW + 4_000, NOW + 5_100, NOW + 5_900] {
        e.tick(at);
        assert!(
            signed(&e.drain()).is_none(),
            "two fast stale writers of three prove nothing, at any age"
        );
    }
    // THIRD's first read timed out; it is asked again within the edit's deadline and answers with 950.
    e.tick(NOW + 6_100);
    e.network.connected(THIRD, NOW + 6_110);
    e.tick(NOW + 6_150);
    assert!(signed(&e.drain()).is_none());
    let frames = sent(&mut e);
    let third = read(&frames, THIRD, 3).clone();
    answer(&mut e, THIRD, &third, Some(&newer), NOW + 6_200);
    let out = e.drain();
    let draft = signed(&out).unwrap_or_else(|| panic!("every writer answered: {out:?}"));
    assert_eq!(draft.tags, vec![p(2), p(3), p(4)], "built on 950, not 900");
    assert!(draft.created_at > newer.created_at);
}

#[test]
fn a_read_sent_before_an_edit_began_is_asked_again_for_it() {
    let cached = event(1, 10000, 900, "", vec![p(2)]);
    let mut e = engine(&cached);
    let mute = |target| protocol::Action::Mute {
        kind: "person".into(),
        target,
        value: true,
    };
    act(&mut e, &cached.pubkey, mute(pk(4)));
    let frames = sent(&mut e);
    let (fast, slow) = (
        read(&frames, FAST, 10000).clone(),
        read(&frames, SLOW, 10000).clone(),
    );
    // A second edit of the same list joins the first one's read while that read is in flight.
    e.input(
        protocol::Input::Action {
            req: "second".into(),
            account: cached.pubkey.clone(),
            action: mute(pk(5)),
        },
        NOW + 150,
    );
    answer(&mut e, FAST, &fast, Some(&cached), NOW + 200);
    answer(&mut e, SLOW, &slow, None, NOW + 250);
    let out = e.drain();
    let first =
        signed(&out).unwrap_or_else(|| panic!("the first edit's read was answered: {out:?}"));
    assert_eq!(first.tags, vec![p(2), p(4)]);
    let first = first.clone();
    support::finish(&mut e, "edit", 1, first.clone());
    // Another device's list, newer than the first edit, that only SLOW holds.
    let newer = event(1, 10000, first.created_at + 10, "", vec![p(2), p(4), p(3)]);
    assert_eq!(
        out.iter()
            .filter(|o| matches!(o, protocol::Output::Sign { .. }))
            .count(),
        1,
        "answers to a read sent before the second edit began are not its read: {out:?}"
    );
    e.tick(NOW + 400);
    assert!(
        signed(&e.drain()).is_none(),
        "not on answers older than the second edit"
    );
    // The finished reads let both relays go idle; the asked-again read reconnects them.
    e.network.connected(FAST, NOW + 401);
    e.network.connected(SLOW, NOW + 401);
    e.tick(NOW + 450);
    assert!(signed(&e.drain()).is_none());
    // Both relays are asked again for the second edit; SLOW now holds another device's newer list.
    let frames = sent(&mut e);
    let (fast, slow) = (
        read(&frames, FAST, 10000).clone(),
        read(&frames, SLOW, 10000).clone(),
    );
    answer(&mut e, FAST, &fast, None, NOW + 500);
    assert!(signed(&e.drain()).is_none(), "one relay of two");
    answer(&mut e, SLOW, &slow, Some(&newer), NOW + 2_000);
    let out = e.drain();
    let second = signed(&out).unwrap_or_else(|| panic!("both relays answered again: {out:?}"));
    assert!(
        second.tags.contains(&p(3)) && second.tags.contains(&p(5)),
        "{:?}",
        second.tags
    );
}

#[test]
fn an_edit_read_takes_a_relay_slot_held_by_an_answered_live_feed() {
    let cached = event(1, 10000, 900, "", vec![p(2)]);
    let newer = event(1, 10000, 950, "", vec![p(2), p(3)]);
    let mut e = engine(&cached);
    for relay in [FAST, SLOW] {
        e.network
            .relay_information(relay, r#"{"limitation":{"max_subscriptions":1}}"#);
    }
    // The account's notifications feed holds each relay's only slot, answered and live.
    e.input(
        protocol::Input::Open {
            sub: "notifications".into(),
            query: protocol::Query {
                source: protocol::Source::Notifications,
                account: Some(cached.pubkey.clone()),
                target: Some(cached.pubkey.clone()),
                ..Default::default()
            },
        },
        NOW + 1,
    );
    e.network.connected(FAST, NOW + 2);
    e.network.connected(SLOW, NOW + 2);
    e.tick(NOW + 5);
    e.drain();
    for (relay, frame) in sent(&mut e) {
        if frame[0] == "REQ" {
            e.network
                .message(&relay, &json!(["EOSE", frame[1]]).to_string(), NOW + 6);
        }
    }
    e.tick(NOW + 8);
    e.drain();
    sent(&mut e);
    let out = act(
        &mut e,
        &cached.pubkey,
        protocol::Action::Mute {
            kind: "person".into(),
            target: pk(4),
            value: true,
        },
    );
    assert!(signed(&out).is_none(), "{out:?}");
    e.tick(NOW + 150); // past the relays' 100 ms REQ pacing
    assert!(signed(&e.drain()).is_none());
    let frames = sent(&mut e);
    let (fast, slow) = (
        read(&frames, FAST, 10000).clone(),
        read(&frames, SLOW, 10000).clone(),
    );
    answer(&mut e, FAST, &fast, Some(&cached), NOW + 200);
    answer(&mut e, SLOW, &slow, Some(&newer), NOW + 300);
    let out = e.drain();
    let draft = signed(&out).unwrap_or_else(|| panic!("both relays answered: {out:?}"));
    assert_eq!(draft.tags, vec![p(2), p(3), p(4)]);
}
