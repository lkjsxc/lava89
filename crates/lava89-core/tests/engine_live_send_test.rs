#![allow(clippy::unwrap_used, clippy::expect_used)]
//! NIP-53 send regressions: a relay's acceptance keeps a chat message's history even when the
//! store has already let the message go, and no chat message for a room the account may not
//! send to reaches the signer, whatever route (draft, raw applet, native action) asks for it.
mod engine_live_support;
use engine_live_support::*;
use lava89_core::engine::{
    Engine,
    protocol::{Action, Input, Output},
    wire,
};
use lava89_core::store::Store;
use serde_json::json;

fn room_engine() -> (Engine, String) {
    let mut e = Engine::new();
    e.store
        .insert(activity(1, "room", "live", SEC - 3000, &[]), None);
    (e, address(1, "room"))
}

fn root(room: &str) -> Vec<Vec<String>> {
    vec![tag(&["a", room, "", "root"])]
}

/// Whether a raw applet publication of a kind-1311 event reaches the signer.
fn applet_signs(e: &mut Engine, author: u8, tags: &[Vec<String>]) -> bool {
    let mut s = wire::Session::default();
    let act = json!({"t":"act","req":"raw","action":{"a":"publish","as":key(author).public_key(),
        "what":{"k":"applet","kind":1311,"content":"hi","tags":tags}}});
    for input in s.input(serde_json::from_value(act).unwrap(), e).unwrap() {
        e.input(input, NOW);
    }
    review::output(&mut s, e).iter().any(|f| f["t"] == "sign")
}

/// Whether a native publication of `kind` reaches the signer, and as whom.
fn native_signs(e: &mut Engine, author: u8, kind: &str, tags: &[Vec<String>]) -> Option<String> {
    let account = key(author).public_key();
    e.input(
        Input::Action {
            req: format!("native-{kind}"),
            account: account.clone(),
            action: Action::Publish {
                kind: kind.into(),
                content: "hi".into(),
                target: None,
                tags: tags.to_vec(),
            },
        },
        NOW,
    );
    e.drain().into_iter().find_map(|o| match o {
        Output::Sign { event, .. } => {
            assert_eq!(event.kind, 1311);
            Some(event.pubkey)
        }
        _ => None,
    })
}

fn every_route_signs(e: &mut Engine, author: u8, tags: &[Vec<String>]) -> [bool; 3] {
    let account = key(author).public_key();
    [
        applet_signs(e, author, tags),
        native_signs(e, author, "live-chat", tags).is_some_and(|p| p == account),
        native_signs(e, author, "applet:1311", tags).is_some_and(|p| p == account),
    ]
}

#[test]
fn raw_chat_for_a_closed_room_never_reaches_the_signer() {
    let (mut e, room) = room_engine();
    assert_eq!(every_route_signs(&mut e, 2, &root(&room)), [true; 3]);
    // Absent: the stream is not retained.
    let absent = address(4, "elsewhere");
    assert_eq!(every_route_signs(&mut e, 2, &root(&absent)), [false; 3]);
    // No room at all, and two different rooms.
    assert_eq!(every_route_signs(&mut e, 2, &[]), [false; 3]);
    let mut both = root(&room);
    both.extend(root(&absent));
    assert_eq!(every_route_signs(&mut e, 2, &both), [false; 3]);
    // Muted for this account only: another account still may.
    let (mut e, room) = room_engine();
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
    assert_eq!(every_route_signs(&mut e, 2, &root(&room)), [false; 3]);
    assert_eq!(every_route_signs(&mut e, 3, &root(&room)), [true; 3]);
    // Deleted by its author.
    let (mut e, room) = room_engine();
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
    assert_eq!(every_route_signs(&mut e, 2, &root(&room)), [false; 3]);
}

/// A room engine whose store keeps one ordinary event, with a send already on its way out.
fn sent_then_evicted() -> (Engine, wire::Session, lava89_protocol::NostrEvent) {
    let (mut e, room) = room_engine();
    e.store = Store::with_caps(1, 8);
    e.store
        .insert(activity(1, "room", "live", SEC - 3000, &[]), None);
    e.network.configure(vec![review::RELAY.into()], NOW - 1000);
    e.network.connected(review::RELAY, NOW);
    let mut s = wire::Session::default();
    let unsigned = ask(&mut s, &mut e, 2, &room, "kept").expect("sign request");
    let sent = sign(&mut s, &mut e, 2, &unsigned, NOW + 5);
    e.network.connected(review::RELAY, NOW + 6);
    e.tick(NOW + 7);
    let _ = review::frames(&mut e);
    assert!(e.store.get(&sent.id).is_some());
    assert!(!batched(&e, &sent.id), "reserved, not yet history");
    // Retention lets the message go before any relay answers.
    e.store
        .insert(event(3, 1, vec![], "newer", sent.created_at + 100), None);
    assert!(e.store.get(&sent.id).is_none(), "evicted before settlement");
    (e, s, sent)
}

fn batched(e: &Engine, id: &str) -> bool {
    e.pending.batch().iter().any(|l| l.id_hex() == id)
}

fn answer(e: &mut Engine, s: &mut wire::Session, id: &str, ok: bool) {
    e.network.message(
        review::RELAY,
        &json!(["OK", id, ok, if ok { "" } else { "blocked: no" }]).to_string(),
        NOW + 8,
    );
    let _ = review::output(s, e);
}

#[test]
fn an_accepted_send_keeps_its_history_after_eviction() {
    let (mut e, mut s, sent) = sent_then_evicted();
    answer(&mut e, &mut s, &sent.id, true);
    assert!(batched(&e, &sent.id), "accepted send lost its history");
}

#[test]
fn a_refused_send_after_eviction_leaves_no_history() {
    let (mut e, mut s, sent) = sent_then_evicted();
    answer(&mut e, &mut s, &sent.id, false);
    assert!(!batched(&e, &sent.id));
}

#[test]
fn an_accepted_send_its_author_deleted_leaves_no_history() {
    let (mut e, mut s, sent) = sent_then_evicted();
    e.store
        .insert(event(2, 5, vec![tag(&["e", &sent.id])], "", SEC + 1), None);
    answer(&mut e, &mut s, &sent.id, true);
    assert!(!batched(&e, &sent.id), "deleted send became history");
}
