#![allow(clippy::expect_used)]
use super::*;
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};
use std::collections::BTreeSet;

pub(super) const RELAY: &str = "wss://resume.test/";
pub(super) const NOW: u64 = 200_000;

pub(super) fn events() -> Vec<NostrEvent> {
    let key = generate_secret_key();
    [100, 100, 101, 100]
        .into_iter()
        .enumerate()
        .map(|(i, created_at)| {
            finalize_event(
                &EventTemplate {
                    pubkey: None,
                    created_at,
                    kind: 1,
                    content: format!("{i} {}", "x".repeat(1024)),
                    tags: vec![vec!["t".into(), "resume".into()]],
                },
                &key,
            )
            .expect("disposable signed event")
        })
        .collect()
}

fn req(n: &mut Network) -> Value {
    n.drain_effects()
        .into_iter()
        .filter_map(|effect| match effect {
            Effect::Send(_, text) => serde_json::from_str::<Value>(&text).ok(),
            _ => None,
        })
        .find(|frame| frame[0] == "REQ")
        .expect("REQ")
}

pub(super) fn deliver(
    n: &mut Network,
    store: &mut Store,
    wire: &Value,
    event: &NostrEvent,
    verify: bool,
    now: u64,
) -> usize {
    let text = json!(["EVENT", wire, event]).to_string();
    assert!(n.message(RELAY, &text, now).is_some());
    if verify {
        n.confirm_page_event(RELAY, wire.as_str().expect("wire"), event);
        store.insert(event.clone(), Some(RELAY));
        n.event(RELAY, event, now);
    }
    text.len()
}

#[derive(Clone, Copy, Debug)]
pub(super) enum Family {
    Exact,
    ExactFull,
    Timeline,
    Tag,
    Time,
    Truncated,
}

pub(super) fn setup(family: Family, notes: &[NostrEvent]) -> (Network, Store, NostrFilter, Value) {
    let mut n = Network::default();
    let store = Store::new(100);
    let mut filter = NostrFilter {
        kinds: Some(vec![1]),
        since: Some(99),
        until: Some(120),
        limit: Some(3),
        ..Default::default()
    };
    match family {
        Family::Exact | Family::ExactFull | Family::Truncated => {
            let mut ids: Vec<_> = notes[..3].iter().map(|event| event.id.clone()).collect();
            if matches!(family, Family::Exact | Family::Truncated) {
                ids.push(notes[3].id.clone());
            }
            if matches!(family, Family::Exact) {
                filter.limit = Some(5);
            }
            ids.sort();
            filter.ids = Some(ids);
        }
        Family::Timeline | Family::Time => {
            filter.authors = Some(vec![notes[0].pubkey.clone()]);
        }
        Family::Tag => {
            filter.tags.insert("t".into(), vec!["resume".into()]);
        }
    }
    let owner = if matches!(family, Family::Time) {
        "~time-older:120000:fixture:reader"
    } else {
        // Internal read wants preserve the logical selector across replans.
        "~prefetch:reader"
    };
    n.configure(vec![RELAY.into()], NOW);
    n.relay_information(RELAY, r#"{"limitation":{"max_subscriptions":1}}"#);
    n.plan(
        vec![(
            owner.into(),
            filter.clone(),
            Query {
                source: Source::Relay,
                target: Some(RELAY.into()),
                ..Default::default()
            },
        )],
        &store,
        NOW,
    );
    n.connected_with_store(RELAY, NOW + 100, Some(&store));
    n.tick_with_store(NOW + 200, Some(&store));
    let initial = req(&mut n);
    (n, store, filter, initial)
}

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Evidence {
    ids: BTreeSet<String>,
    frontier: BTreeSet<String>,
    cursor: Option<u64>,
    exhausted: bool,
    page_eose: bool,
    oldest: Option<u64>,
    time_edge: Option<crate::engine::protocol::TimeEdge>,
}

pub(super) fn run(
    family: Family,
    notes: &[NostrEvent],
    interrupt: bool,
    optimize: bool,
    backlog: bool,
) -> (Evidence, usize, usize, u64) {
    let (mut n, mut store, filter, first) = setup(family, notes);
    let mut sent_bytes = 0;
    // A reverse-ordered historical stream with a duplicate and ties at the quota.
    let first_wire = &first[1];
    sent_bytes += deliver(
        &mut n,
        &mut store,
        first_wire,
        &notes[0],
        !backlog,
        NOW + 220,
    );
    sent_bytes += deliver(
        &mut n,
        &mut store,
        first_wire,
        &notes[0],
        !backlog,
        NOW + 230,
    );
    let partial_bytes = sent_bytes;
    n.verifying = backlog;
    let mut replay_bytes = 0;
    let (wire, wire_filter, start) = if interrupt {
        n.close_group(RELAY, first_wire.as_str().expect("wire"));
        n.tick_with_store(NOW + 400, optimize.then_some(&store));
        let replay = req(&mut n);
        assert_ne!(&replay[1], first_wire);
        assert_eq!(replay[2]["since"], first[2]["since"]);
        assert_eq!(replay[2]["until"], first[2]["until"]);
        assert_eq!(replay[2]["limit"], first[2]["limit"]);
        assert!(
            n.message(
                RELAY,
                &json!(["EVENT", first_wire, notes[3]]).to_string(),
                NOW + 401
            )
            .is_none()
        );
        n.message(RELAY, &json!(["EOSE", first_wire]).to_string(), NOW + 402);
        assert!(!n.requests.values().any(|r| r.page_eose));
        (
            replay[1].clone(),
            lava89_protocol::parse_filter_value(&replay[2]).expect("filter"),
            NOW + 410,
        )
    } else {
        (
            first_wire.clone(),
            lava89_protocol::parse_filter_value(&first[2]).expect("filter"),
            NOW + 240,
        )
    };
    let mut at = start;
    for index in if interrupt { vec![0, 1, 2] } else { vec![1, 2] } {
        let note = &notes[index];
        if lava89_protocol::matches_filter(note, &wire_filter) {
            let bytes = deliver(&mut n, &mut store, &wire, note, true, at);
            if interrupt {
                replay_bytes += bytes;
            }
            // A fixed 4 KiB/s application link model, not wall-clock RTT.
            at += (bytes as u64 * 1000).div_ceil(4096);
        }
    }
    if backlog && !interrupt {
        n.confirm_page_event(RELAY, wire.as_str().expect("wire"), &notes[0]);
        store.insert(notes[0].clone(), Some(RELAY));
    }
    n.verifying = false;
    n.message(RELAY, &json!(["EOSE", wire]).to_string(), at);
    let r = n.requests.values().next().expect("retained request");
    assert!(r.received.verified());
    let mut evidence = Evidence {
        ids: notes
            .iter()
            .filter(|e| store.lease(&e.id).is_some())
            .map(|e| e.id.clone())
            .collect(),
        frontier: r.received.iter().cloned().collect(),
        cursor: n.page_cursor(&filter),
        exhausted: n.page_exhausted(&filter),
        page_eose: r.page_eose,
        oldest: r.oldest,
        time_edge: None,
    };
    if matches!(family, Family::Time) {
        evidence.time_edge =
            Some(n.time_edge("~time-older:120000:fixture:reader", &store, Some(100)));
    }
    (evidence, partial_bytes, replay_bytes, at - NOW)
}
