#![allow(clippy::expect_used, clippy::panic)]
//! A bookmark or joined-channel edit replaces the whole list, so it never drops what another device added.
#[path = "list_fresh/support.rs"]
mod fresh;
#[path = "engine_pins/support.rs"]
mod support;
use fresh::{FAST, SLOW, act, answer, engine, read, refused, sent, signed};
use lava89_core::engine::{
    Engine,
    protocol::{Action, Input, Output},
};
use support::{NOW, event, finish, frames, pin_tag, unsigned};

fn note(n: u8) -> String {
    format!("{n:02x}").repeat(32)
}

#[test]
fn a_bookmark_keeps_the_newer_list_a_slower_relay_holds() {
    let cached = event(1, 10003, 90, "", vec![pin_tag(&note(1))]);
    let hinted = vec!["e".into(), note(2), "wss://hint.test/".into()];
    let newer = event(1, 10003, 95, "sealed", vec![pin_tag(&note(1)), hinted]);
    let mut e = engine(&cached);
    let add = Action::Bookmark {
        id: note(3),
        value: true,
    };
    let mut out = act(&mut e, &cached.pubkey, add);
    let frames = sent(&mut e);
    if signed(&out).is_none() {
        let fast = read(&frames, FAST, 10003).clone();
        let slow = read(&frames, SLOW, 10003).clone();
        answer(&mut e, FAST, &fast, Some(&cached), NOW + 100);
        assert!(signed(&e.drain()).is_none(), "one stale relay is no proof");
        answer(&mut e, SLOW, &slow, Some(&newer), NOW + 2_000);
        out = e.drain();
    }
    let draft = signed(&out).expect("the edit reaches the signer");
    let mut expected = newer.tags.clone();
    expected.push(pin_tag(&note(3)));
    assert_eq!(draft.tags, expected);
    assert_eq!(draft.content, "sealed");
}

#[test]
fn a_list_that_arrives_while_the_signer_is_open_is_not_overwritten() {
    for kind in [10003, 10005] {
        let cached = event(1, kind, 90, "", vec![pin_tag(&note(1))]);
        let newer = event(1, kind, 95, "", vec![pin_tag(&note(1)), pin_tag(&note(2))]);
        let mut e: Engine = engine(&cached);
        let id = note(3);
        let action = if kind == 10003 {
            Action::Bookmark { id, value: true }
        } else {
            Action::ChannelJoin { id, on: true }
        };
        let mut out = act(&mut e, &cached.pubkey, action);
        if signed(&out).is_none() {
            let frames = sent(&mut e);
            for relay in [FAST, SLOW] {
                let req = read(&frames, relay, kind).clone();
                answer(&mut e, relay, &req, Some(&cached), NOW + 200);
            }
            out = e.drain();
        }
        let draft = unsigned(out);
        e.enqueue(SLOW.into(), newer.clone());
        e.tick(NOW + 300);
        e.drain();
        frames(&mut e);
        let out = finish(&mut e, "edit", 1, draft);
        let held = e.store.replaceable(&cached.pubkey, kind).expect("list");
        assert_eq!(held.tags, newer.tags, "kind {kind}");
        assert_eq!(refused(&out), Some("stale-list"), "kind {kind}");
        assert!(!frames(&mut e).iter().any(|frame| frame[0] == "EVENT"));
    }
}

#[test]
fn bookmarks_added_while_one_read_is_open_are_all_kept() {
    let cached = event(1, 10003, 90, "", vec![pin_tag(&note(1))]);
    let mut e = engine(&cached);
    for (req, n) in [("edit", 2), ("again", 3)] {
        e.input(
            Input::Action {
                req: req.into(),
                account: cached.pubkey.clone(),
                action: Action::Bookmark {
                    id: note(n),
                    value: true,
                },
            },
            NOW + 10 + u64::from(n),
        );
    }
    for relay in [FAST, SLOW] {
        e.network.connected(relay, NOW + 14);
    }
    e.tick(NOW + 100);
    let open = sent(&mut e);
    for relay in [FAST, SLOW] {
        let req = read(&open, relay, 10003).clone();
        answer(&mut e, relay, &req, Some(&cached), NOW + 200);
    }
    let first = e.drain();
    let signs = |out: &[Output]| {
        out.iter()
            .filter(|o| matches!(o, Output::Sign { .. }))
            .count()
    };
    assert_eq!(signs(&first), 1, "one edit of a list signs at a time");
    // The first signer prompt stays open past the second edit's own 20-second deadline.
    e.tick(NOW + 25_000);
    let out = e.drain();
    assert_eq!((signs(&out), refused(&out)), (0, None), "{out:?}");
    finish(&mut e, "edit", 1, unsigned(first));
    e.tick(NOW + 25_100);
    let second = e.drain();
    assert_eq!(refused(&second), None);
    finish(&mut e, "again", 1, unsigned(second));
    let list = e.store.replaceable(&cached.pubkey, 10003).expect("list");
    assert_eq!(list.tags, [1, 2, 3].map(|n| pin_tag(&note(n))));
}
