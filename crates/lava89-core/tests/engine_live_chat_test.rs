#![allow(clippy::unwrap_used, clippy::expect_used)]
//! NIP-53 review regressions for stream chat: a room reads its own messages however busy other
//! rooms are, hidden lines never take a shown line's place, a stream that is not shown has no
//! chat and takes none, and a send that no relay took never stays as history.
mod engine_live_support;
use engine_live_support::*;
use lava89_core::engine::{Engine, wire};
use serde_json::json;

fn room_engine() -> (Engine, String) {
    let mut e = Engine::new();
    e.store
        .insert(activity(1, "room", "live", SEC - 3000, &[]), None);
    (e, address(1, "room"))
}

#[test]
fn a_busy_room_elsewhere_never_displaces_this_rooms_history() {
    let (mut e, room) = room_engine();
    let mine: Vec<_> = (0..3)
        .map(|i| chat(3, &room, &format!("mine {i}"), SEC - 2900 + i))
        .collect();
    for ev in &mine {
        e.store.insert(ev.clone(), None);
    }
    // 2,100 newer messages in another room, more than any global scan window.
    let other = address(1, "busy");
    for i in 0..2100 {
        e.store
            .insert(chat(4, &other, "busy", SEC - 2000 + i), None);
    }
    let q = json!({"source":"stream","id":room,"account":key(9).public_key()});
    let mut want: Vec<String> = mine.iter().rev().map(|e| e.id.clone()).collect();
    assert_eq!(chat_ids(&rows(&mut e, q)), want);
    // A history page ending before the newest message still finds the older ones.
    let q = json!({"source":"stream","id":room,"until":(SEC - 2899) * 1000});
    want.remove(0);
    assert_eq!(chat_ids(&rows(&mut e, q)), want);
}

#[test]
fn muted_lines_do_not_use_up_the_room() {
    let (mut e, room) = room_engine();
    let shown = chat(3, &room, "still here", SEC - 2900);
    e.store.insert(shown.clone(), None);
    for i in 0..250 {
        e.store
            .insert(chat(4, &room, "noise", SEC - 2800 + i), None);
    }
    e.store.insert(mutes(9, &[4]), None);
    let q = json!({"source":"stream","id":room,"account":key(9).public_key()});
    let out = rows(&mut e, q);
    assert_eq!(chat_ids(&out), vec![shown.id.clone()]);
    // Muted chat is never taken as a sign of life (the scan looks at the newest 200 lines).
    assert!(out[0].get("chatAt").is_none(), "{}", out[0]);
    let (mut e, room) = room_engine();
    e.store.insert(shown.clone(), None);
    for i in 0..5 {
        e.store.insert(chat(4, &room, "noise", SEC - 100 + i), None);
    }
    e.store.insert(mutes(9, &[4]), None);
    let q = json!({"source":"stream","id":room,"account":key(9).public_key()});
    assert_eq!(rows(&mut e, q)[0]["chatAt"], (SEC - 2900) * 1000);
}

#[test]
fn same_second_messages_keep_one_order_and_appear_once() {
    let (mut e, room) = room_engine();
    let a = chat(3, &room, "a", SEC - 100);
    let b = chat(5, &room, "b", SEC - 100);
    for ev in [&a, &b, &a] {
        e.store.insert(ev.clone(), Some("wss://replay.test"));
    }
    let mut want = vec![a.id.clone(), b.id.clone()];
    want.sort();
    want.reverse();
    assert_eq!(
        chat_ids(&rows(&mut e, json!({"source":"stream","id":room}))),
        want
    );
}

#[test]
fn a_stream_that_is_not_shown_has_no_chat_and_takes_none() {
    // Unknown activity: messages exist, but neither a stream nor a draft is possible.
    let mut e = Engine::new();
    let room = address(1, "room");
    e.store.insert(chat(3, &room, "orphan", SEC - 10), None);
    assert!(rows(&mut e, json!({"source":"stream","id":room})).is_empty());
    let mut s = wire::Session::default();
    assert!(
        ask(&mut s, &mut e, 2, &room, "hi").is_none(),
        "unknown stream"
    );
    // Known, but the account mutes the host it names.
    let (mut e, _) = room_engine();
    e.store.insert(
        activity(
            1,
            "room",
            "live",
            SEC - 20,
            &[tag(&["p", &key(6).public_key(), "", "Host"])],
        ),
        None,
    );
    e.store.insert(mutes(2, &[6]), None);
    let mut s = wire::Session::default();
    assert!(ask(&mut s, &mut e, 2, &room, "hi").is_none(), "muted host");
    assert!(
        ask(&mut s, &mut e, 3, &room, "hi").is_some(),
        "another account may"
    );
}

#[test]
fn a_stream_deleted_while_signing_takes_no_message() {
    let (mut e, room) = room_engine();
    let mut s = wire::Session::default();
    let unsigned = ask(&mut s, &mut e, 2, &room, "late").expect("sign request");
    e.store.insert(
        event(
            1,
            5,
            vec![tag(&["a", &room]), tag(&["k", "30311"])],
            "",
            SEC - 1,
        ),
        None,
    );
    let signed = sign(&mut s, &mut e, 2, &unsigned, NOW + 5);
    let out = review::output(&mut s, &mut e);
    assert!(
        out.iter().any(|m| m["t"] == "error" || m["ok"] == false),
        "{out:?}"
    );
    assert!(e.store.get(&signed.id).is_none());
}

#[test]
fn a_send_no_relay_takes_leaves_no_message_behind() {
    let (mut e, room) = room_engine();
    e.network.configure(vec![review::RELAY.into()], NOW - 1000);
    let mut s = wire::Session::default();
    let unsigned = ask(&mut s, &mut e, 2, &room, "lost").expect("sign request");
    let lost = sign(&mut s, &mut e, 2, &unsigned, NOW + 5);
    let pending = rows(&mut e, json!({"source":"stream","id":room}));
    assert_eq!(pending[1]["id"], lost.id);
    assert_eq!(pending[1]["pending"], true);
    // The relay never answers; the publication expires.
    for t in 0..40 {
        e.tick(NOW + 10 + t * 1000);
        let _ = review::output(&mut s, &mut e);
    }
    assert!(e.store.get(&lost.id).is_none(), "phantom message kept");
    assert!(chat_ids(&rows(&mut e, json!({"source":"stream","id":room}))).is_empty());
}

#[test]
fn a_send_a_relay_took_stays_and_stops_pending() {
    let (mut e, room) = room_engine();
    e.network.configure(vec![review::RELAY.into()], NOW - 1000);
    e.network.connected(review::RELAY, NOW);
    let mut s = wire::Session::default();
    let unsigned = ask(&mut s, &mut e, 2, &room, "kept").expect("sign request");
    let kept = sign(&mut s, &mut e, 2, &unsigned, NOW + 5);
    e.network.connected(review::RELAY, NOW + 6);
    e.tick(NOW + 7);
    let _ = review::frames(&mut e);
    e.network.message(
        review::RELAY,
        &json!(["OK", kept.id, true, ""]).to_string(),
        NOW + 8,
    );
    let _ = review::output(&mut s, &mut e);
    let out = rows(&mut e, json!({"source":"stream","id":room}));
    assert_eq!(out[1]["id"], kept.id);
    assert!(out[1].get("pending").is_none(), "{}", out[1]);
    assert!(e.store.get(&kept.id).is_some());
}
