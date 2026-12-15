#![allow(clippy::expect_used, clippy::panic)]
//! Duet 52 item 1: a follow or mute edit builds on the cached list only after the account's relays have answered
//! this edit's read. One relay finishing alone, here a fast relay holding a stale copy, never establishes freshness:
//! the slower relay's newer list (another device's change) is kept, or the edit is refused, never overwritten.
#[path = "engine_pins/support.rs"]
mod support;
use lava89_core::engine::{Engine, network::Effect, protocol};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};
use support::{NOW, OTHER, RELAY, configure, event};

const FAST: &str = RELAY;
const SLOW: &str = OTHER;

fn pk(seed: u8) -> String {
    event(seed, 1, 1, "", vec![]).pubkey
}
fn p(seed: u8) -> Vec<String> {
    vec!["p".into(), pk(seed)]
}
/// The engine with two connected relays, holding this device's cached (stale) list.
fn engine(cached: &NostrEvent) -> Engine {
    let mut e = Engine::new();
    configure(&mut e, &[FAST, SLOW]);
    e.store.insert(cached.clone(), None);
    e.drain();
    e
}
/// Frames sent since the last call, with their relay.
fn sent(e: &mut Engine) -> Vec<(String, Value)> {
    e.network
        .drain_effects()
        .into_iter()
        .filter_map(|effect| match effect {
            Effect::Send(relay, text) => {
                Some((relay, serde_json::from_str(&text).expect("relay frame")))
            }
            _ => None,
        })
        .collect()
}
/// The list-edit read this action sent to `relay`: the account's `kind` list alone.
fn read<'a>(frames: &'a [(String, Value)], relay: &str, kind: u64) -> &'a Value {
    frames
        .iter()
        .find(|(r, f)| r == relay && f[0] == "REQ" && f[2]["kinds"] == json!([kind]))
        .map(|(_, f)| f)
        .unwrap_or_else(|| panic!("no kind {kind} list read to {relay}: {frames:?}"))
}
fn answer(e: &mut Engine, relay: &str, req: &Value, list: Option<&NostrEvent>, now: u64) {
    if let Some(list) = list {
        let received = e
            .network
            .message(relay, &json!(["EVENT", req[1], list]).to_string(), now)
            .expect("requested relay event");
        e.enqueue(relay.into(), received);
    }
    e.network
        .message(relay, &json!(["EOSE", req[1]]).to_string(), now);
    e.tick(now);
}
fn act(e: &mut Engine, account: &str, action: protocol::Action) -> Vec<protocol::Output> {
    e.input(
        protocol::Input::Action {
            req: "edit".into(),
            account: account.into(),
            action,
        },
        NOW + 10,
    );
    let mut out = e.drain();
    // Relays open on demand: this edit's read is what connects them.
    e.network.connected(FAST, NOW + 11);
    e.network.connected(SLOW, NOW + 11);
    e.tick(NOW + 100);
    out.extend(e.drain());
    out
}
fn signed(out: &[protocol::Output]) -> Option<&lava89_protocol::UnsignedNostrEvent> {
    out.iter().find_map(|o| match o {
        protocol::Output::Sign { event, .. } => Some(event),
        _ => None,
    })
}
fn refused(out: &[protocol::Output]) -> Option<&str> {
    out.iter().find_map(|o| match o {
        protocol::Output::Error { code, .. } => Some(code.as_str()),
        _ => None,
    })
}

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

#[test]
fn of_three_relays_two_answering_are_enough_only_after_the_grace() {
    const THIRD: &str = "wss://third-pins.test/";
    let cached = event(1, 3, 900, "", vec![p(2)]);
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
    read(&frames, THIRD, 3);
    answer(&mut e, FAST, &fast, Some(&cached), NOW + 200);
    answer(&mut e, SLOW, &slow, None, NOW + 300);
    e.tick(NOW + 4_000);
    assert!(
        signed(&e.drain()).is_none(),
        "two of three, before the grace: wait for the third"
    );
    e.tick(NOW + 5_100);
    let out = e.drain();
    let draft = signed(&out).unwrap_or_else(|| panic!("a majority after the grace: {out:?}"));
    assert_eq!(draft.tags, vec![p(2), p(4)]);
}
