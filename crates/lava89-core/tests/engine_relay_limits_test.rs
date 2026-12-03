#![allow(clippy::expect_used)]
use lava89_core::{
    engine::{
        network::{Effect, Network},
        protocol::Query,
    },
    store::Store,
};
use lava89_protocol::NostrFilter;
use serde_json::{Value, json};

const R: &str = "wss://capacity.example/";
const REASON: &str = "rate-limited: too many subscriptions";

fn want(index: usize) -> (String, NostrFilter, Query) {
    (
        format!("reader{index}"),
        NostrFilter {
            kinds: Some(vec![1]),
            search: Some(format!("reader{index}")),
            ..Default::default()
        },
        Query::default(),
    )
}

fn frames(n: &mut Network) -> Vec<Value> {
    n.drain_effects()
        .into_iter()
        .filter_map(|effect| match effect {
            Effect::Send(_, text) => Some(serde_json::from_str(&text).expect("frame")),
            _ => None,
        })
        .collect()
}

fn setup() -> Network {
    let mut n = Network::default();
    n.configure(vec![R.into()], 0);
    n.plan((0..5).map(want).collect(), &Store::new(0), 0);
    n.connected(R, 10);
    n
}

fn cap(n: &Network) -> u64 {
    n.stats()[0]["maxReqs"].as_u64().expect("cap")
}

fn recv(n: &mut Network, frame: Value, now: u64) {
    n.message(R, &frame.to_string(), now);
}

#[test]
fn explicit_closed_learns_one_or_two_slots_then_recovers() {
    for accepted in [1, 2] {
        let mut n = setup();
        let mut live = vec![frames(&mut n).remove(0)];
        for i in 1..accepted {
            n.tick(10 + 100 * i);
            live.push(frames(&mut n).remove(0));
        }
        let at = 10 + 100 * accepted;
        n.tick(at);
        let rejected = frames(&mut n).remove(0);
        recv(&mut n, json!(["CLOSED", rejected[1], REASON]), at + 1);
        assert_eq!(n.open_wires()[R], accepted as usize);
        assert_eq!(cap(&n), accepted);
        assert!(frames(&mut n).is_empty(), "CLOSED needs no CLOSE");
        for req in &live {
            recv(&mut n, json!(["EOSE", req[1]]), at + 2);
        }
        for (offset, notice) in [
            (
                3,
                format!("REQ {}: {REASON}", rejected[1].as_str().expect("id")),
            ),
            (4, format!("unrelated warning for {}: {REASON}", live[0][1])),
            (5, REASON.to_owned()),
            (6, "server maintenance".to_owned()),
        ] {
            recv(&mut n, json!(["NOTICE", notice]), at + offset);
        }
        recv(&mut n, json!(["CLOSED", rejected[1], REASON]), at + 7);
        recv(
            &mut n,
            json!(["CLOSED", "missing", "rate-limited: slow down"]),
            at + 8,
        );
        assert_eq!(n.relays[R].cooldown_until, 0);
        assert_eq!(n.open_wires()[R], accepted as usize);
        assert_eq!(cap(&n), accepted);
        assert!(frames(&mut n).is_empty());
        n.tick(at + 30_000);
        assert!(frames(&mut n).is_empty(), "no capacity probe during rest");
        n.tick(at + 30_001);
        assert_eq!(cap(&n), accepted + 1);
        let probe = frames(&mut n);
        assert_eq!(probe.len(), 1);
        assert_eq!(probe[0][0], "REQ");
        assert_ne!(probe[0][1], rejected[1]);
        assert_eq!(n.open_wires()[R], accepted as usize + 1);
    }
}

#[test]
fn scoped_notice_explicitly_closes_only_the_named_current_wire() {
    let mut n = setup();
    let first = frames(&mut n).remove(0);
    n.tick(110);
    let second = frames(&mut n).remove(0);
    let reason = format!("subscription {}: {REASON}", second[1].as_str().expect("id"));
    recv(&mut n, json!(["NOTICE", reason]), 111);
    assert_eq!(frames(&mut n), vec![json!(["CLOSE", second[1]])]);
    assert_eq!(cap(&n), 1);
    assert_eq!(n.open_wires()[R], 1);
    recv(&mut n, json!(["EOSE", first[1]]), 112);
    assert_eq!(n.open_wires()[R], 1, "other live reader remains");
    recv(&mut n, json!(["NOTICE", reason]), 113);
    assert!(frames(&mut n).is_empty(), "late notice is inert");
    n.tick(30_111);
    assert_eq!(cap(&n), 2, "late notice did not extend rest");
}

#[test]
fn zero_accepted_slots_does_not_probe_until_rest_ends() {
    let mut n = setup();
    let first = frames(&mut n).remove(0);
    recv(
        &mut n,
        json!(["CLOSED", first[1], "maximum subscriptions reached"]),
        11,
    );
    assert_eq!(cap(&n), 0);
    n.tick(30_010);
    assert!(frames(&mut n).is_empty());
    n.tick(30_011);
    assert_eq!(cap(&n), 1);
    assert_eq!(frames(&mut n).iter().filter(|f| f[0] == "REQ").count(), 1);
}

#[test]
fn generic_rate_warning_rests_without_releasing_live_wires() {
    let mut n = setup();
    let first = frames(&mut n).remove(0);
    recv(
        &mut n,
        json!(["NOTICE", "rate-limited: too many requests"]),
        11,
    );
    assert_eq!(cap(&n), 4);
    assert_eq!(n.open_wires()[R], 1);
    recv(&mut n, json!(["EOSE", first[1]]), 12);
    n.tick(30_010);
    assert!(frames(&mut n).is_empty());
    n.tick(30_011);
    assert!(!frames(&mut n).is_empty());
}

#[test]
fn subscription_frequency_is_rate_not_capacity() {
    let mut n = setup();
    let first = frames(&mut n).remove(0);
    recv(
        &mut n,
        json!([
            "CLOSED",
            first[1],
            "rate-limited: too many subscriptions per minute"
        ]),
        11,
    );
    assert_eq!(cap(&n), 4);
    assert_eq!(n.relays[R].cooldown_until, 30_011);
    n.tick(30_010);
    assert!(frames(&mut n).is_empty());
}

#[test]
fn capacity_rest_survives_restart_and_clock_rollback() {
    let mut n = setup();
    let first = frames(&mut n).remove(0);
    recv(&mut n, json!(["CLOSED", first[1], REASON]), 11);
    let saved = n.quality_json(1000);
    for now in [1001, 0] {
        let mut restored = Network::default();
        restored.restore_quality(&saved, now);
        restored.configure(vec![R.into()], now);
        restored.plan(vec![want(0)], &Store::new(0), now);
        restored.connected(R, now + 1);
        assert_eq!(cap(&restored), 0);
        assert!(frames(&mut restored).is_empty());
        restored.tick(now + 30_011);
        assert_eq!(cap(&restored), 1);
        assert_eq!(
            frames(&mut restored)
                .iter()
                .filter(|f| f[0] == "REQ")
                .count(),
            1
        );
    }
}
