#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The `badges` source: what each view asks the read relays for, and how a
//! typed reference picks the view.
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
#[path = "engine_badges_support/mod.rs"]
mod support;
use common::{event, tag};
use lava89_core::engine::Engine;
use lava89_protocol::{AddressPointer, encode_naddr, encode_npub};
use serde_json::{Value, json};
use support::{address, award, definition, open, pk, profile};

fn requests(query: Value, setup: impl FnOnce(&mut Engine)) -> Vec<Value> {
    let mut e = Engine::new();
    setup(&mut e);
    e.network
        .configure(vec![engine_review_support::RELAY.into()], 200_000);
    let _ = open(&mut e, query);
    e.network.connected(engine_review_support::RELAY, 210_001);
    for t in 0..20 {
        e.tick(210_002 + t * 500);
    }
    engine_review_support::frames(&mut e)
        .into_iter()
        .filter(|f| f[0] == "REQ")
        .flat_map(|f| f.as_array().unwrap()[2..].to_vec())
        .collect()
}
fn has(filters: &[Value], want: Value) -> bool {
    filters.iter().any(|f| {
        want.as_object()
            .unwrap()
            .iter()
            .all(|(k, v)| f.get(k) == Some(v))
    })
}

#[test]
fn a_holder_view_reads_both_list_kinds_awards_and_missing_pairs() {
    let a = address(4, "a");
    let missing = "e".repeat(64);
    let reads = requests(json!({"source":"badges","pubkey":pk(1)}), |e| {
        e.store
            .insert(profile(1, 10008, &[(&a, &missing)], 10), None);
    });
    assert!(
        has(&reads, json!({"kinds":[10008],"authors":[pk(1)]})),
        "{reads:?}"
    );
    assert!(
        has(
            &reads,
            json!({"kinds":[30008],"authors":[pk(1)],"#d":["profile_badges"]})
        ),
        "{reads:?}"
    );
    assert!(has(&reads, json!({"kinds":[8],"#p":[pk(1)]})), "{reads:?}");
    assert!(has(&reads, json!({"ids":[missing]})), "{reads:?}");
    assert!(
        has(
            &reads,
            json!({"kinds":[30009],"authors":[pk(4)],"#d":["a"]})
        ),
        "{reads:?}"
    );
}

#[test]
fn a_badge_view_reads_its_definition_and_only_its_issuers_awards() {
    let a = address(4, "a");
    let reads = requests(json!({"source":"badges","tag":a}), |e| {
        e.store.insert(award(4, &a, &[2], 10), None);
    });
    assert!(
        has(&reads, json!({"kinds":[8],"authors":[pk(4)],"#a":[a]})),
        "{reads:?}"
    );
    assert!(
        has(
            &reads,
            json!({"kinds":[30009],"authors":[pk(4)],"#d":["a"]})
        ),
        "{reads:?}"
    );
    let faces = reads.iter().find(|f| f["kinds"] == json!([0])).unwrap();
    assert!(faces["authors"].as_array().unwrap().contains(&json!(pk(2))));
}

#[test]
fn following_reads_awards_to_follows_and_signed_out_reads_nothing_personal() {
    let reads = requests(
        json!({"source":"badges","show":"following","account":pk(1)}),
        |e| {
            e.store
                .insert(event(1, 3, vec![tag(&["p", &pk(3)])], "", 1), None);
        },
    );
    assert!(has(&reads, json!({"kinds":[8],"#p":[pk(3)]})), "{reads:?}");
    assert!(
        reads
            .iter()
            .filter(|f| f["kinds"] == json!([8]))
            .all(|f| f.get("#p").is_some()),
        "{reads:?}"
    );
    let mine = requests(json!({"source":"badges","show":"mine"}), |_| {});
    assert!(!mine.iter().any(|f| f["kinds"] == json!([8])), "{mine:?}");
}

#[test]
fn references_pick_a_holder_or_a_badge() {
    let mut e = Engine::new();
    let a = address(4, "a");
    let given = award(4, &a, &[1], 10);
    e.store.insert(given.clone(), None);
    e.store.insert(definition(4, "a", "A", 5), None);
    let npub = encode_npub(&pk(1)).unwrap();
    let rows = open(&mut e, json!({"source":"badges","ref":npub})).0;
    assert_eq!(rows[0]["address"], json!(a));
    let naddr = encode_naddr(&AddressPointer {
        pubkey: pk(4),
        identifier: "a".into(),
        kind: 30009,
        relays: Some(vec!["wss://badges.test".into()]),
    })
    .unwrap();
    let rows = open(&mut e, json!({"source":"badges","ref":naddr})).0;
    assert_eq!(rows[0]["name"], "A");
    assert_eq!(rows[1]["person"]["pubkey"], json!(pk(1)));
    // A note id names neither: nobody's badges, not someone else's.
    let rows = open(&mut e, json!({"source":"badges","ref":given.id})).0;
    assert!(rows.is_empty());
}
