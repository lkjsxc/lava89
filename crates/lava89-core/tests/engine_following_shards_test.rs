#![cfg(feature = "following-shards")]
#![allow(clippy::expect_used)]

use lava89_core::{
    engine::{
        network::{Effect, Network},
        protocol::{Query, Source},
    },
    store::Store,
};
use lava89_protocol::{
    EventTemplate, NostrEvent, NostrFilter, finalize_event, parse_secret_key_hex,
};
use serde_json::{Value, json};

const GENERAL: &str = "wss://general.test/";
const FIRST: &str = "wss://first.test/";
const SECOND: &str = "wss://second.test/";
const NOW: u64 = 10_000;

fn signed(person: usize, kind: u64, at: u64, tags: Vec<Vec<String>>) -> NostrEvent {
    let key = parse_secret_key_hex(&format!("{person:064x}")).expect("fixture scalar");
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: at,
            kind,
            content: String::new(),
            tags,
        },
        &key,
    )
    .expect("signed fixture")
}

fn outbox(person: usize, relay: &str, at: u64) -> NostrEvent {
    signed(
        person,
        10002,
        at,
        vec![vec!["r".into(), relay.into(), "write".into()]],
    )
}

fn plan(network: &mut Network, store: &Store, filter: &NostrFilter, q: &Query, now: u64) {
    network.plan(vec![("head".into(), filter.clone(), q.clone())], store, now);
}

fn frames(network: &mut Network, now: u64) -> Vec<(String, Value)> {
    let connecting: Vec<_> = network
        .relays
        .iter()
        .filter(|(_, relay)| relay.connecting)
        .map(|(url, _)| url.clone())
        .collect();
    for url in connecting {
        network.connected(&url, now);
    }
    network
        .drain_effects()
        .into_iter()
        .filter_map(|effect| {
            let Effect::Send(url, frame) = effect else {
                return None;
            };
            Some((url, serde_json::from_str(&frame).expect("wire frame")))
        })
        .collect()
}

fn fixture() -> (
    Network,
    Store,
    Query,
    NostrFilter,
    NostrEvent,
    String,
    String,
) {
    let alice = signed(1, 1, 9, vec![]);
    let bob = signed(2, 1, 8, vec![]);
    let unknown = signed(3, 1, 7, vec![]);
    let store = {
        let mut store = Store::new(100);
        store.insert(outbox(1, FIRST, 1), None);
        store.insert(outbox(2, SECOND, 1), None);
        store
    };
    let mut network = Network::default();
    network.configure(vec![GENERAL.into()], NOW);
    let query = Query {
        source: Source::Home,
        account: Some(alice.pubkey.clone()),
        ..Default::default()
    };
    let filter = NostrFilter {
        authors: Some(vec![
            alice.pubkey.clone(),
            bob.pubkey.clone(),
            unknown.pubkey.clone(),
        ]),
        kinds: Some(vec![1, 6, 1068, 1111, 30023]),
        limit: Some(200),
        ..Default::default()
    };
    (
        network,
        store,
        query,
        filter,
        alice,
        bob.pubkey,
        unknown.pubkey,
    )
}

#[test]
fn new_signed_route_changes_the_selector_and_rejects_the_retired_wire() {
    let (mut network, mut store, query, filter, alice, bob, unknown) = fixture();
    plan(&mut network, &store, &filter, &query, NOW);
    let initial = frames(&mut network, NOW + 10);
    let (first, second, fallback) = {
        let pick = |relay: &str| {
            initial
                .iter()
                .find(|(url, frame)| url == relay && frame[0] == "REQ")
                .map(|(_, frame)| frame)
                .expect("initial wire")
        };
        (pick(FIRST), pick(SECOND), pick(GENERAL))
    };
    assert_eq!(first[2]["authors"], json!([alice.pubkey]));
    assert_eq!(second[2]["authors"], json!([bob]));
    assert_eq!(fallback[2]["authors"], json!([unknown]));
    store.insert(outbox(1, SECOND, 2), None);
    plan(&mut network, &store, &filter, &query, NOW + 20);
    network.tick(NOW + 250);
    let moved = frames(&mut network, NOW + 250);
    let (_, replacement) = moved
        .iter()
        .find(|(url, f)| url == SECOND && f[0] == "REQ")
        .expect("new selector generation");
    assert_ne!(replacement[1], second[1]);
    let mut expected = [alice.pubkey.clone(), bob];
    expected.sort();
    assert_eq!(replacement[2]["authors"], json!(expected));
    assert!(
        network
            .message(
                SECOND,
                &json!(["EVENT", second[1], alice]).to_string(),
                NOW + 255
            )
            .is_none()
    );
    assert!(
        network
            .message(
                SECOND,
                &json!(["EVENT", replacement[1], alice]).to_string(),
                NOW + 256
            )
            .is_some()
    );
}

#[test]
fn explicit_reader_intent_keeps_the_full_author_filter() {
    let (mut network, store, mut query, filter, _, _, _) = fixture();
    query.filters.relay_hints.push(GENERAL.into());
    plan(&mut network, &store, &filter, &query, NOW);
    let requests = frames(&mut network, NOW + 10);
    let mut expected = filter.authors.expect("author selector");
    expected.sort();
    assert!(
        requests.iter().any(|(url, f)| {
            url == GENERAL && f[0] == "REQ" && f[2]["authors"] == json!(expected)
        })
    );
    assert!(
        requests
            .iter()
            .filter(|(_, f)| f[0] == "REQ")
            .all(|(_, f)| { f[2]["authors"] == json!(expected) })
    );
}

#[test]
fn an_empty_verified_outbox_page_adds_its_author_to_configured_repair() {
    let (mut network, store, query, filter, alice, _, unknown) = fixture();
    plan(&mut network, &store, &filter, &query, NOW);
    let initial = frames(&mut network, NOW + 10);
    let (_, outbox) = initial
        .iter()
        .find(|(url, frame)| url == FIRST && frame[0] == "REQ")
        .expect("signed outbox");
    network.message(FIRST, &json!(["EOSE", outbox[1]]).to_string(), NOW + 20);
    plan(&mut network, &store, &filter, &query, NOW + 25);
    network.tick(NOW + 250);
    let repaired = frames(&mut network, NOW + 250);
    let mut authors = [alice.pubkey, unknown];
    authors.sort();
    assert!(repaired.iter().any(|(url, frame)| {
        url == GENERAL && frame[0] == "REQ" && frame[2]["authors"] == json!(authors)
    }));
}

#[test]
fn fresh_plans_rotate_one_signed_alternate_and_age_delivery_evidence() {
    let (mut network, mut store, query, filter, alice, _, _) = fixture();
    let third = "wss://third.test/";
    let mut list = vec![];
    for relay in [FIRST, SECOND, third] {
        list.push(vec!["r".into(), relay.into(), "write".into()]);
    }
    store.insert(signed(1, 10002, 2, list), None);
    store.insert(alice.clone(), Some(third));
    let alice_routes = |network: &mut Network, at: u64| {
        plan(network, &store, &filter, &query, at);
        frames(network, at + 10)
            .into_iter()
            .filter(|(_, frame)| frame[0] == "REQ" && frame[2]["until"].is_null())
            .filter(|(_, frame)| {
                frame[2]["authors"]
                    .as_array()
                    .is_some_and(|authors| authors.iter().any(|author| author == &alice.pubkey))
            })
            .map(|(url, _)| url)
            .collect::<std::collections::BTreeSet<_>>()
    };
    assert_eq!(
        alice_routes(&mut network, NOW),
        [FIRST.into(), third.into()].into()
    );
    let tomorrow = NOW + 86_400_000;
    let mut fresh = Network::default();
    fresh.configure(vec![GENERAL.into()], tomorrow);
    assert_eq!(
        alice_routes(&mut fresh, tomorrow),
        [SECOND.into(), third.into()].into()
    );
    let expired = NOW + 9 * 86_400_000;
    let mut fresh = Network::default();
    fresh.configure(vec![GENERAL.into()], expired);
    assert_eq!(
        alice_routes(&mut fresh, expired),
        [FIRST.into(), third.into()].into()
    );
}
