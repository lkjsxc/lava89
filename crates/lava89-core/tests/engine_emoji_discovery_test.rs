#![allow(clippy::expect_used)]
#[path = "engine_emoji_own/support.rs"]
mod support;
use lava89_core::engine::{Engine, wire::Session};
use lava89_protocol::{AddressPointer, encode_naddr};
use serde_json::{Value, json};
use support::*;

fn view(engine: &mut Engine, query: Value) -> Vec<Value> {
    let mut session = Session::default();
    let input = serde_json::from_value(json!({"t":"open","sub":"catalog","query":query,"window":{"anchor":"top","before":0,"after":800}})).expect("open");
    for input in session.input(input, engine).expect("query") {
        engine.input(input, NOW);
    }
    let input = serde_json::from_value(
        json!({"t":"window","sub":"catalog","anchor":"top","before":0,"after":800}),
    )
    .expect("window");
    for input in session.input(input, engine).expect("window query") {
        engine.input(input, NOW + 1);
    }
    engine
        .drain()
        .into_iter()
        .flat_map(|out| session.output(out, engine))
        .map(|out| serde_json::to_value(out).expect("wire output"))
        .filter(|out| out["t"] == "rows")
        .last()
        .expect("rows")["rows"]
        .as_array()
        .expect("array")
        .clone()
}
fn pack(seed: u8, at: u64, d: &str, title: &str) -> lava89_protocol::NostrEvent {
    event(
        seed,
        30030,
        at,
        "",
        vec![
            vec!["d".into(), d.into()],
            vec!["title".into(), title.into()],
            emoji("cat"),
        ],
    )
}
#[test]
fn catalog_keeps_newest_coordinate_and_exact_lookup_for_address_and_naddr() {
    let mut engine = Engine::new();
    let old = pack(2, 1, "cats:wave", "Old");
    let newer = pack(2, 2, "cats:wave", "New");
    let other = pack(3, 3, "cats:wave", "Other");
    let address = format!("30030:{}:cats:wave", newer.pubkey);
    let owner = event(
        1,
        10030,
        4,
        "",
        vec![
            vec!["a".into(), address.clone(), RELAY.into()],
            emoji("direct"),
        ],
    );
    for e in [newer.clone(), old, other, owner.clone()] {
        engine.store.insert(e, None);
    }
    let rows = view(
        &mut engine,
        json!({"source":"emoji-sets","account":owner.pubkey}),
    );
    assert_eq!(rows.len(), 2);
    let row = rows
        .iter()
        .find(|r| r["address"] == address)
        .expect("newest row");
    assert_eq!(row["title"], "New");
    assert_eq!(row["saved"], true);
    assert_eq!(row["emojis"][0]["code"], "cat");
    let naddr = encode_naddr(&AddressPointer {
        kind: 30030,
        identifier: "cats:wave".into(),
        pubkey: newer.pubkey.clone(),
        relays: Some(vec![RELAY.into()]),
    })
    .expect("encode");
    for reference in [address.clone(), naddr] {
        let found = view(&mut engine, json!({"source":"emoji-sets","ref":reference}));
        assert_eq!(found.len(), 1);
        assert_eq!(found[0]["address"], address);
        assert_eq!(found[0]["saved"], false);
    }
}
#[test]
fn signed_out_catalog_and_per_set_projection_are_bounded() {
    let mut engine = Engine::new();
    let mut tags = vec![vec!["d".into(), "large".into()]];
    tags.extend((0..4100).map(|n| emoji(&format!("cat{n}"))));
    tags.push(vec![
        "emoji".into(),
        "invalid space".into(),
        "http://bad.test/".into(),
    ]);
    let large = event(2, 30030, 100, "", tags);
    let address = format!("30030:{}:large", large.pubkey);
    engine.store.insert(large, None);
    for n in 1..40 {
        engine
            .store
            .insert(pack(3, n, &format!("other{n}"), "Other"), None);
    }
    let rows = view(&mut engine, json!({"source":"emoji-sets"}));
    assert_eq!(rows.len(), 16);
    let row = rows
        .iter()
        .find(|r| r["address"] == address)
        .expect("large");
    assert_eq!(
        row["count"], 4095,
        "the d tag is one of the 4,096 read tags"
    );
    assert_eq!(row["limited"], true);
    assert_eq!(row["preview"].as_array().expect("preview").len(), 12);
}

#[test]
fn followed_use_selects_public_list_references_and_preserves_reader_membership() {
    let mut engine = Engine::new();
    let recommended = pack(5, 1, "foreign-set", "Used");
    let created_by_follow = pack(2, 2, "own-set", "Made");
    let followed = created_by_follow.pubkey.clone();
    let address = format!("30030:{}:foreign-set", recommended.pubkey);
    let usage = event(2, 10030, 3, "", vec![vec!["a".into(), address.clone()]]);
    let reader = event(1, 3, 4, "", vec![vec!["p".into(), followed]]);
    let id = recommended.id.clone();
    for e in [recommended, created_by_follow, usage, reader.clone()] {
        engine.store.insert(e, None);
    }
    let rows = view(
        &mut engine,
        json!({"source":"emoji-sets","account":reader.pubkey,"scope":{"type":"usedByFollowing"}}),
    );
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["address"], address);
    assert_eq!(rows[0]["saved"], false);
    assert_eq!(rows[0]["note"]["id"], id);
}
