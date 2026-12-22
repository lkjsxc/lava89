#![allow(clippy::expect_used, clippy::panic)]
use super::*;
use crate::engine::{network::Effect, wire::Input};
use lava89_protocol::{
    EventTemplate, NostrEvent, UnsignedNostrEvent, finalize_event, parse_secret_key_hex,
};
use serde_json::{Value, json};

#[path = "fence_test.rs"]
mod fence;
#[path = "fence_copies_test.rs"]
mod fence_copies;
#[path = "ownership_test.rs"]
mod ownership;
#[path = "press_test.rs"]
mod press;
#[path = "scope_test.rs"]
mod scope;
#[path = "validation_test.rs"]
mod validation;
#[path = "wires_test.rs"]
mod wires;

const NOW: u64 = 1_000_000;
const A: &str = "wss://a.test/";
const B: &str = "wss://b.test/";

fn sign(key: &str, kind: u64, at: u64, tags: Vec<Vec<String>>, content: &str) -> NostrEvent {
    let key = parse_secret_key_hex(&key.repeat(32)).expect("fixture");
    finalize_event(
        &EventTemplate {
            kind,
            created_at: at,
            tags,
            content: content.into(),
            pubkey: None,
        },
        &key,
    )
    .expect("signed fixture")
}
fn tag(name: &str, value: &str) -> Vec<String> {
    vec![name.into(), value.into()]
}
fn list(at: u64, member: usize) -> NostrEvent {
    sign("01", 3, at, vec![tag("p", &format!("{member:064x}"))], "")
}
fn account() -> String {
    lava89_protocol::public_key_from_secret_hex(&"01".repeat(32)).expect("fixture")
}
fn accounts() -> Accounts {
    let mut a = Accounts::default();
    a.add("extension", Some(&account())).expect("A");
    a
}
fn engine(relays: &[&str]) -> Engine {
    let mut e = Engine::new();
    e.network.hold_fixture_sockets(NOW + 60_000);
    e.follow_care_accounts(&accounts(), false);
    e.network
        .configure(relays.iter().map(|url| url.to_string()).collect(), NOW);
    for relay in relays {
        e.network.relay_opened(relay, NOW);
    }
    e.network.drain_effects();
    e
}
fn request(req: &str, mode: ReadMode) -> Start {
    Start {
        req: req.into(),
        query: Query::Recovery { mode },
    }
}
fn states(rows: Vec<Output>) -> Vec<Value> {
    rows.into_iter()
        .map(|row| {
            let msg = serde_json::to_value(row).expect("wire");
            assert_eq!(msg["t"], "follow-care.state");
            msg
        })
        .collect()
}
fn terminal(rows: &[Value]) -> &Value {
    assert_eq!(
        rows.iter()
            .filter(|x| x["update"]["kind"] == "finished")
            .count(),
        1
    );
    &rows.last().expect("finished")["update"]["outcome"]
}
fn poll(e: &mut Engine, now: u64) -> Vec<Value> {
    let mut batches = e.poll_follow_care(now);
    assert_eq!(batches.len(), 1);
    let (client, messages) = batches.remove(0);
    assert_eq!(client, 1);
    states(messages)
}
fn start(e: &mut Engine) -> Vec<Value> {
    let rows = states(e.start_follow_care(1, request("r", ReadMode::Probe), NOW));
    e.tick(NOW);
    rows
}
fn requests(e: &mut Engine) -> BTreeMap<String, String> {
    dispatch(e, None)
}
fn dispatch(e: &mut Engine, failed: Option<&str>) -> BTreeMap<String, String> {
    e.network
        .drain_effects()
        .into_iter()
        .filter_map(|effect| {
            let Effect::Send(url, data) = effect else {
                return None;
            };
            let msg: Value = serde_json::from_str(&data).expect("sent");
            if msg[0] == "CLOSE" {
                return None;
            }
            assert_eq!(msg[0], "REQ");
            assert_eq!(msg[2], json!({"authors":[account()],"kinds":[3],"limit":1}));
            assert_eq!(msg.as_array().expect("request").len(), 3);
            e.network
                .care_send_result(&url, &data, failed != Some(&url));
            Some((url, msg[1].as_str().expect("wire").to_owned()))
        })
        .collect()
}
fn frame(e: &mut Engine, url: &str, msg: Value) {
    if let Some(event) = e.network.message(url, &msg.to_string(), NOW + 1) {
        e.enqueue(url.into(), event);
    }
}
fn row(e: &mut Engine, url: &str, wire: &str, event: &NostrEvent) {
    frame(e, url, json!(["EVENT", wire, event]));
}
fn eose(e: &mut Engine, url: &str, wire: &str) {
    frame(e, url, json!(["EOSE", wire]));
}
fn chunks(messages: &[Value]) -> Vec<&Value> {
    messages
        .iter()
        .map(|m| &m["update"])
        .filter(|u| u["kind"] == "recoveryChunk")
        .collect()
}
fn observation<'a>(rows: &'a [Value], url: &str) -> &'a Value {
    rows.iter()
        .map(|m| &m["update"]["observation"])
        .find(|o| o["relay"] == url)
        .expect("observation")
}

#[test]
fn canonical_and_superseded_versions_survive_per_relay_without_any_writes() {
    let mut e = engine(&[A, B]);
    let new = list(950, 1);
    let old = list(900, 2);
    e.store.insert(new.clone(), None);
    let revision = e.store.revision();
    let cache = start(&mut e);
    assert_eq!(cache[0]["update"]["cohortBase"]["id"], new.id);
    assert_eq!(
        chunks(&cache)[0]["snapshot"]["evidence"]["kind"],
        "canonicalCache"
    );
    let wires = requests(&mut e);
    row(&mut e, A, &wires[A], &new);
    assert!(e.queue.is_empty());
    row(&mut e, B, &wires[B], &old);
    eose(&mut e, A, &wires[A]);
    eose(&mut e, B, &wires[B]);
    let pending = poll(&mut e, NOW + 1);
    assert_eq!(observation(&pending, B)["status"]["kind"], "verifying");
    assert!(chunks(&pending).is_empty());
    e.tick(NOW + 2);
    let result = poll(&mut e, NOW + 2);
    assert_eq!(terminal(&result)["kind"], "completeBounded");
    assert_eq!(observation(&result, A)["snapshot"], new.id);
    assert_eq!(observation(&result, B)["snapshot"], old.id);
    assert_eq!(chunks(&result).len(), 2);
    assert_eq!(e.pending.len(), 0);
    assert_eq!(e.store.revision(), revision);
    assert!(e.store.lease(&old.id).is_none());
    assert!(e.poll_follow_care(NOW + 3).is_empty());
    for (index, msg) in cache.iter().chain(&pending).chain(&result).enumerate() {
        assert_eq!(msg["sequence"], index);
        assert_eq!(msg["asOfMs"], NOW);
    }
}

#[test]
fn identical_payload_on_two_wires_is_observed_twice_known_or_queued() {
    for known in [true, false] {
        let mut e = engine(&[A, B]);
        let event = list(950, 1);
        if known {
            e.store.insert(event.clone(), None);
        }
        start(&mut e);
        let wires = requests(&mut e);
        for relay in [A, B] {
            row(&mut e, relay, &wires[relay], &event);
            eose(&mut e, relay, &wires[relay]);
        }
        assert_eq!(e.queue.len(), usize::from(!known));
        e.tick(NOW + 2);
        let result = poll(&mut e, NOW + 2);
        assert_eq!(terminal(&result)["kind"], "completeBounded");
        for relay in [A, B] {
            assert_eq!(observation(&result, relay)["snapshot"], event.id);
        }
        assert_eq!(e.pending.len(), 0);
        assert_eq!(e.store.lease(&event.id).is_some(), known);
    }
}

#[test]
fn independent_ordinary_copy_keeps_canonical_ingestion_in_either_order() {
    for ordinary_first in [true, false] {
        let mut e = engine(&[A]);
        let event = list(950, 1);
        start(&mut e);
        let wires = requests(&mut e);
        if ordinary_first {
            e.enqueue(B.into(), event.clone());
        }
        row(&mut e, A, &wires[A], &event);
        if !ordinary_first {
            e.enqueue(B.into(), event.clone());
        }
        assert_eq!(e.queue.len(), 1);
        eose(&mut e, A, &wires[A]);
        e.tick(NOW + 2);
        let result = poll(&mut e, NOW + 2);
        assert_eq!(observation(&result, A)["snapshot"], event.id);
        assert_eq!(e.pending.len(), 1);
        assert!(e.store.lease(&event.id).is_some());
    }
}
