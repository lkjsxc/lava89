#![allow(clippy::expect_used)]
//! Delayed follow-pack edits use the account's own fresh, verified list.
#[path = "list_fresh/support.rs"]
mod fresh;
#[path = "engine_pins/support.rs"]
mod support;
use fresh::*;
use lava89_core::engine::{
    Engine,
    accounts::Accounts,
    action_window::Queue,
    protocol::{Action, FollowSelection},
    wire,
};
use serde_json::json;
use support::{NOW, event, finish};

fn setup(keys: &[u8]) -> (Engine, FollowSelection) {
    let mut e = engine(&event(1, 3, 900, "", vec![p(2)]));
    let pack = event(
        9,
        39089,
        10,
        "",
        vec![
            vec!["d".into(), "pack".into()],
            p(1),
            p(2),
            p(3),
            p(4),
            p(5),
        ],
    );
    let selection = FollowSelection {
        address: Some(format!("39089:{}:pack", pack.pubkey)),
        revision: Some(pack.id.clone()),
        pubkeys: keys.iter().copied().map(pk).collect(),
    };
    e.store.insert(pack, None);
    (e, selection)
}

fn request(e: &mut Engine, selection: FollowSelection) -> Vec<(String, serde_json::Value)> {
    let out = act(e, &pk(1), Action::FollowMany(selection));
    assert!(signed(&out).is_none());
    assert_eq!(refused(&out), None);
    let frames = sent(e);
    answer(e, FAST, read(&frames, FAST, 3), None, NOW + 150);
    let out = e.drain();
    assert!(signed(&out).is_none());
    assert_eq!(refused(&out), None);
    frames
}

fn pending(e: &mut Engine, selection: FollowSelection) -> lava89_protocol::UnsignedNostrEvent {
    let frames = request(e, selection);
    answer(e, SLOW, read(&frames, SLOW, 3), None, NOW + 200);
    signed(&e.drain()).expect("fresh list").clone()
}

#[test]
fn slower_relays_newer_list_and_its_entire_tag_prefix_survive() {
    let (mut e, selected) = setup(&[2, 3, 4, 5]);
    let frames = request(&mut e, selected);
    let mut pet = p(2);
    pet.extend(["wss://hint.test".into(), "pet".into()]);
    let tags = vec![
        p(1),
        pet,
        p(3),
        vec!["client".into(), "elsewhere".into(), "other".into()],
        vec!["t".into(), "kept".into()],
        p(2),
    ];
    let latest = event(1, 3, 950, r#"{"wss://pins.test":{}}"#, tags);
    e.store.insert(event(1, 10000, 905, "", vec![p(2)]), None);
    answer(
        &mut e,
        SLOW,
        read(&frames, SLOW, 3),
        Some(&latest),
        NOW + 200,
    );
    let out = e.drain();
    assert_eq!(refused(&out), None, "{out:?}");
    let draft = signed(&out).expect("fresh list");
    assert_eq!(draft.kind, 3);
    assert_eq!(draft.created_at, 951);
    assert_eq!(draft.content, latest.content);
    assert_eq!(draft.tags, [latest.tags, vec![p(4), p(5)]].concat());
}

#[test]
fn a_silent_relay_never_allows_cached_edit_and_absence_needs_all_answers() {
    let (mut e, selection) = setup(&[3]);
    request(&mut e, selection.clone());
    e.tick(NOW + 20_050);
    support::error(e.drain(), "list-not-fresh");
    let mut empty = engine(
        &e.store
            .get(selection.revision.as_deref().expect("revision"))
            .expect("pack"),
    );
    let draft = pending(&mut empty, selection);
    assert_eq!(draft.tags, vec![p(3)]);
}

#[test]
fn direct_batches_reject_self_public_private_muted_nonmembers_duplicates_and_noops() {
    for keys in [&[1, 5][..], &[3, 5], &[4, 5], &[6], &[5, 5], &[2], &[]] {
        let (mut e, selection) = setup(keys);
        let mute = event(1, 10000, 900, "opaque", vec![p(3)]);
        e.private_lists.insert(mute.id.clone(), vec![p(4)]);
        e.store.insert(mute, None);
        let out = act(&mut e, &pk(1), Action::FollowMany(selection));
        assert!(signed(&out).is_none());
        assert!(refused(&out).is_some());
    }
}

#[test]
fn changes_during_lookup_or_while_signing_abort_without_replacing_the_base() {
    for change in [3, 10000, 39089, 5] {
        for waiting_for_signature in [false, true] {
            let (mut e, selection) = setup(&[4]);
            let frames = request(&mut e, selection.clone());
            let reply = |e: &mut Engine| answer(e, SLOW, read(&frames, SLOW, 3), None, NOW + 200);
            if waiting_for_signature {
                reply(&mut e);
            }
            let mutation = match change {
                3 => event(1, 3, 960, "", vec![p(5)]),
                10000 => event(1, 10000, 960, "", vec![p(4)]),
                39089 => event(
                    9,
                    39089,
                    960,
                    "",
                    vec![vec!["d".into(), "pack".into()], p(4)],
                ),
                _ => event(
                    9,
                    5,
                    960,
                    "",
                    vec![vec!["a".into(), selection.address.expect("address")]],
                ),
            };
            e.store.insert(mutation, None);
            let base = e.store.replaceable(&pk(1), 3).expect("base");
            let out = if waiting_for_signature {
                let draft = signed(&e.drain()).expect("draft").clone();
                finish(&mut e, "edit", 1, draft)
            } else {
                reply(&mut e);
                e.drain()
            };
            if change == 3 && !waiting_for_signature {
                assert_eq!(signed(&out).expect("merged").tags, vec![p(5), p(4)]);
            } else {
                assert!(signed(&out).is_none());
                assert!(refused(&out).is_some());
            }
            assert_eq!(e.store.replaceable(&pk(1), 3).expect("base").id, base.id);
            assert!(sent(&mut e).iter().all(|(_, frame)| frame[0] != "EVENT"));
        }
    }
}

#[test]
fn replacing_or_removing_original_signer_cancels_delayed_approval_but_switching_preserves_it() {
    for change in ["replace", "remove", "switch"] {
        let (mut e, selection) = setup(&[4]);
        let draft = pending(&mut e, selection);
        let mut before = Accounts::default();
        before.add("extension", Some(&pk(1))).expect("signer");
        let mut after = before.clone();
        match change {
            "replace" => after.add("extension", Some(&pk(1))).expect("replacement"),
            "remove" => after.remove(&pk(1)).expect("removed"),
            _ => after.add("extension", Some(&pk(2))).expect("switch"),
        }
        e.reconcile_follow_accounts(&before, &after, &mut Queue::default(), NOW + 201);
        if change == "remove" {
            after.add("extension", Some(&pk(1))).expect("re-added");
        }
        if change != "switch" {
            support::error(e.drain(), "cancelled");
        }
        let out = finish(&mut e, "edit", 1, draft);
        if change == "switch" {
            assert_eq!(refused(&out), None);
            assert_eq!(
                e.store.replaceable(&pk(1), 3).expect("changed").tags,
                vec![p(2), p(4)]
            );
        } else {
            support::error(out, "unknown-sign-request");
            assert_eq!(
                e.store.replaceable(&pk(1), 3).expect("unchanged").tags,
                vec![p(2)]
            );
            assert!(sent(&mut e).iter().all(|(_, frame)| frame[0] != "EVENT"));
        }
    }
}

#[test]
fn raw_selection_bounds_and_required_identity_are_checked_at_wire_ingress() {
    let (mut e, s) = setup(&[3]);
    let valid = json!({"a":"follow.many","as":pk(1),"address":s.address,"revision":s.revision,"pubkeys":s.pubkeys});
    let decode = serde_json::from_value::<wire::actions::Action>;
    assert!(decode(valid.clone()).is_ok());
    for keys in [
        vec![pk(3); 50_000],
        (0..4097).map(|n| format!("{n:064x}")).collect(),
        vec!["f".repeat(1_000_000)],
    ] {
        let mut invalid = valid.clone();
        invalid["pubkeys"] = json!(keys);
        assert!(decode(invalid).is_err());
    }
    // More people than a pack holds, or a pack without its revision.
    let many = FollowSelection {
        pubkeys: (0..501).map(|n| format!("{n:064x}")).collect(),
        ..s.clone()
    };
    let missing = FollowSelection {
        revision: None,
        ..s
    };
    for selection in [many, missing] {
        let out = act(&mut e, &pk(1), Action::FollowMany(selection));
        assert_eq!(refused(&out), Some("rejected"));
    }
}
