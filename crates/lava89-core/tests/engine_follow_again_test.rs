#![allow(clippy::expect_used)]
//! Following everybody a recovered list copy has, and whole lists made by applets.
#[path = "list_fresh/support.rs"]
mod fresh;
#[path = "engine_pins/support.rs"]
mod support;
use fresh::*;
use lava89_core::engine::{
    Engine,
    protocol::{Action, FollowSelection},
};
use support::{NOW, event};

fn people(keys: &[u8]) -> Action {
    Action::FollowMany(FollowSelection {
        address: None,
        revision: None,
        pubkeys: keys.iter().copied().map(pk).collect(),
    })
}

/// An applet publishing a whole follow list of `keys`.
fn applet(keys: &[u8]) -> Action {
    Action::Publish {
        kind: "applet:3".into(),
        content: String::new(),
        target: None,
        tags: keys.iter().copied().map(p).collect(),
    }
}

/// Both relays answer the edit's own read; the slow one with `latest`.
fn settle(
    e: &mut Engine,
    action: Action,
    latest: Option<&lava89_protocol::NostrEvent>,
) -> Vec<lava89_core::engine::protocol::Output> {
    let out = act(e, &pk(1), action);
    assert!(signed(&out).is_none(), "waits for a fresh list");
    assert_eq!(refused(&out), None);
    let frames = sent(e);
    answer(e, FAST, read(&frames, FAST, 3), None, NOW + 150);
    answer(e, SLOW, read(&frames, SLOW, 3), latest, NOW + 200);
    e.drain()
}

#[test]
fn everybody_lost_comes_back_on_top_of_the_newest_list_in_one_edit() {
    let mut e = engine(&event(1, 3, 900, "", vec![p(2)]));
    let latest = event(
        1,
        3,
        950,
        "{}",
        vec![p(2), vec!["t".into(), "kept".into()], p(4)],
    );
    let out = settle(&mut e, people(&[3, 4, 5]), Some(&latest));
    assert_eq!(refused(&out), None, "{out:?}");
    let draft = signed(&out).expect("one edit");
    assert_eq!((draft.kind, draft.created_at), (3, 951));
    assert_eq!(draft.content, "{}");
    assert_eq!(draft.tags, [latest.tags, vec![p(3), p(5)]].concat());
}

#[test]
fn a_recovered_selection_refuses_oneself_the_muted_repeats_and_half_a_pack() {
    for keys in [&[1, 5][..], &[3, 5], &[5, 5], &[2], &[]] {
        let mut e = engine(&event(1, 3, 900, "", vec![p(2)]));
        e.store.insert(event(1, 10000, 900, "", vec![p(3)]), None);
        let out = act(&mut e, &pk(1), people(keys));
        assert!(refused(&out).is_some(), "{keys:?}");
    }
    let mut e = engine(&event(1, 3, 900, "", vec![p(2)]));
    let half = Action::FollowMany(FollowSelection {
        address: Some(format!("39089:{}:pack", pk(9))),
        revision: None,
        pubkeys: vec![pk(3)],
    });
    assert_eq!(refused(&act(&mut e, &pk(1), half)), Some("rejected"));
}

#[test]
fn more_people_than_a_pack_holds_come_back_in_one_edit() {
    let mut e = engine(&event(1, 3, 900, "", vec![p(2)]));
    let keys: Vec<_> = (1..=2000).map(|n| format!("{n:064x}")).collect();
    let action = Action::FollowMany(FollowSelection {
        address: None,
        revision: None,
        pubkeys: keys,
    });
    let out = settle(&mut e, action, None);
    assert_eq!(signed(&out).expect("one edit").tags.len(), 2001);
}

#[test]
fn an_applet_cannot_publish_a_list_that_leaves_out_people_followed_now() {
    let held = event(1, 3, 900, "", vec![p(2), p(3)]);
    let out = settle(&mut engine(&held), applet(&[2, 5]), None);
    assert_eq!(refused(&out), Some("follow-list-smaller"));
    let out = settle(&mut engine(&held), applet(&[2, 3, 5]), None);
    let draft = signed(&out).expect("adds only");
    assert_eq!(draft.tags[..3], [p(2), p(3), p(5)]);
    // The newest list decides, not the one held when the applet asked.
    let latest = event(1, 3, 950, "", vec![p(2), p(3), p(4)]);
    let out = settle(&mut engine(&held), applet(&[2, 3, 5]), Some(&latest));
    assert_eq!(refused(&out), Some("follow-list-smaller"));
    // With no list held, the relays must say there is none before one is made.
    let mut e = engine(&event(9, 1, 900, "", vec![]));
    let out = act(&mut e, &pk(1), applet(&[2]));
    assert!(signed(&out).is_none());
    e.tick(NOW + 20_050);
    assert_eq!(refused(&e.drain()), Some("list-not-loaded"));
}
