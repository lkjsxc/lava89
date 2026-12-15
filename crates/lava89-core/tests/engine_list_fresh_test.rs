#![allow(clippy::expect_used, clippy::panic)]
//! Duet 52 item 1: a follow or mute edit builds on the cached list only after the account's relays have answered
//! this edit's read. One relay finishing alone, here a fast relay holding a stale copy, never establishes freshness:
//! the slower relay's newer list (another device's change) is kept, or the edit is refused, never overwritten.
#[path = "list_fresh/support.rs"]
mod fresh;
#[path = "engine_pins/support.rs"]
mod support;
use fresh::*;
use lava89_core::engine::protocol;
use support::{NOW, event};

#[test]
fn a_fast_stale_relay_alone_never_signs_over_a_slower_relays_newer_follow_list() {
    let cached = event(1, 3, 900, "", vec![p(2)]);
    let newer = event(1, 3, 950, "", vec![p(2), p(3)]); // another device followed 3
    let mut e = engine(&cached);
    let out = act(
        &mut e,
        &cached.pubkey,
        protocol::Action::Follow {
            pubkey: pk(4),
            value: true,
        },
    );
    assert!(
        signed(&out).is_none(),
        "no relay has answered this edit's read: {out:?}"
    );
    assert_eq!(refused(&out), None, "the edit waits, it is not refused yet");
    let frames = sent(&mut e);
    let (fast, slow) = (
        read(&frames, FAST, 3).clone(),
        read(&frames, SLOW, 3).clone(),
    );

    answer(&mut e, FAST, &fast, Some(&cached), NOW + 100);
    let out = e.drain();
    assert!(
        signed(&out).is_none(),
        "one fast stale relay proves nothing: {out:?}"
    );

    answer(&mut e, SLOW, &slow, Some(&newer), NOW + 2_000);
    let out = e.drain();
    let draft = signed(&out).unwrap_or_else(|| panic!("both relays answered: {out:?}"));
    assert_eq!(draft.kind, 3);
    assert_eq!(
        draft.tags,
        vec![p(2), p(3), p(4)],
        "the other device's follow is kept"
    );
    assert!(draft.created_at > newer.created_at);
}

#[test]
fn a_fast_stale_relay_alone_never_signs_over_a_slower_relays_newer_mute_list() {
    let cached = event(1, 10000, 900, "", vec![p(2)]);
    let newer = event(
        1,
        10000,
        950,
        "",
        vec![p(2), vec!["t".into(), "spoilers".into()]],
    );
    let mut e = engine(&cached);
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
    let frames = sent(&mut e);
    let (fast, slow) = (
        read(&frames, FAST, 10000).clone(),
        read(&frames, SLOW, 10000).clone(),
    );
    answer(&mut e, FAST, &fast, Some(&cached), NOW + 100);
    assert!(signed(&e.drain()).is_none());
    answer(&mut e, SLOW, &slow, Some(&newer), NOW + 2_000);
    let out = e.drain();
    let draft = signed(&out).unwrap_or_else(|| panic!("{out:?}"));
    assert_eq!(
        draft.tags,
        vec![p(2), vec!["t".into(), "spoilers".into()], p(4)]
    );
}

#[test]
fn a_worker_prepared_mute_on_a_base_a_slower_relay_replaced_is_refused_not_signed() {
    let cached = event(1, 10000, 900, "", vec![p(2)]);
    let newer = event(1, 10000, 950, "", vec![p(2), p(3)]);
    let mut e = engine(&cached);
    let out = act(
        &mut e,
        &cached.pubkey,
        protocol::Action::MutePrepared {
            base: Some(cached.id.clone()),
            tags: vec![p(2), p(4)],
            content: String::new(),
        },
    );
    assert!(signed(&out).is_none(), "{out:?}");
    let frames = sent(&mut e);
    let (fast, slow) = (
        read(&frames, FAST, 10000).clone(),
        read(&frames, SLOW, 10000).clone(),
    );
    answer(&mut e, FAST, &fast, None, NOW + 100);
    assert!(signed(&e.drain()).is_none());
    answer(&mut e, SLOW, &slow, Some(&newer), NOW + 2_000);
    let out = e.drain();
    assert!(signed(&out).is_none(), "{out:?}");
    assert_eq!(refused(&out), Some("stale-list"));
    assert_eq!(
        e.store
            .replaceable(&cached.pubkey, 10000)
            .map(|l| l.id.clone()),
        Some(newer.id)
    );
}

#[test]
fn an_unanswered_relay_refuses_the_edit_with_its_own_reason_at_the_deadline() {
    let cached = event(1, 3, 900, "", vec![p(2)]);
    let mut e = engine(&cached);
    let out = act(
        &mut e,
        &cached.pubkey,
        protocol::Action::Follow {
            pubkey: pk(4),
            value: true,
        },
    );
    assert!(signed(&out).is_none());
    let frames = sent(&mut e);
    let fast = read(&frames, FAST, 3).clone();
    answer(&mut e, FAST, &fast, Some(&cached), NOW + 100);
    e.tick(NOW + 19_000);
    let out = e.drain();
    assert!(
        signed(&out).is_none() && refused(&out).is_none(),
        "still waiting: {out:?}"
    );
    e.tick(NOW + 20_100);
    let out = e.drain();
    assert!(signed(&out).is_none(), "{out:?}");
    assert_eq!(refused(&out), Some("list-not-fresh"));
}

#[test]
fn every_relay_answering_with_nothing_newer_signs_on_the_cached_list() {
    let cached = event(1, 3, 900, "", vec![p(2)]);
    let mut e = engine(&cached);
    act(
        &mut e,
        &cached.pubkey,
        protocol::Action::Follow {
            pubkey: pk(4),
            value: true,
        },
    );
    let frames = sent(&mut e);
    let (fast, slow) = (
        read(&frames, FAST, 3).clone(),
        read(&frames, SLOW, 3).clone(),
    );
    answer(&mut e, FAST, &fast, Some(&cached), NOW + 100);
    answer(&mut e, SLOW, &slow, None, NOW + 200);
    let out = e.drain();
    let draft = signed(&out).unwrap_or_else(|| panic!("{out:?}"));
    assert_eq!(draft.tags, vec![p(2), p(4)]);
}
