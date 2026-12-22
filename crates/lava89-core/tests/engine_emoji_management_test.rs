#![allow(clippy::expect_used)]
#[path = "engine_emoji_own/support.rs"]
mod support;
use lava89_core::engine::{Engine, wire::Session};
use lava89_protocol::{AddressPointer, encode_naddr};
use serde_json::{Value, json};
use support::*;

fn view(engine: &mut Engine, account: &str) -> Vec<Value> {
    let mut session = Session::default();
    let input=serde_json::from_value(json!({"t":"open","sub":"settings-emoji","query":{"source":"emoji-list","account":account},"window":{"anchor":"top","before":0,"after":800}})).expect("wire open");
    for input in session.input(input, engine).expect("settings query") {
        engine.input(input, NOW);
    }
    let input = serde_json::from_value(
        json!({"t":"window","sub":"settings-emoji","anchor":"top","before":0,"after":800}),
    )
    .expect("wire window");
    for input in session.input(input, engine).expect("settings window") {
        engine.input(input, NOW + 1);
    }
    let output = engine
        .drain()
        .into_iter()
        .flat_map(|out| session.output(out, engine))
        .map(|out| serde_json::to_value(out).expect("wire output"))
        .collect::<Vec<_>>();
    output
        .iter()
        .rfind(|out| out["t"] == "rows")
        .expect("settings rows")["rows"]
        .as_array()
        .expect("rows")
        .clone()
}
#[test]
fn management_keeps_direct_order_and_missing_set_membership_with_author_identity() {
    let mut engine = Engine::new();
    let set = event(
        2,
        30030,
        20,
        "",
        vec![
            vec!["d".into(), "cats".into()],
            vec!["title".into(), "Cats".into()],
            emoji("cat"),
        ],
    );
    let address = format!("30030:{}:cats", set.pubkey);
    let missing = format!("30030:{}:not-cached", set.pubkey);
    let list = event(
        1,
        10030,
        10,
        "encrypted opaque",
        vec![
            emoji("own2"),
            emoji("own1"),
            vec!["a".into(), address.clone()],
            vec!["a".into(), missing.clone()],
        ],
    );
    for event in [
        list.clone(),
        set.clone(),
        event(
            2,
            0,
            21,
            r#"{"name":"Set author","picture":"https://images.test/face.png"}"#,
            vec![],
        ),
    ] {
        engine.store.insert(event, None);
    }
    let rows = view(&mut engine, &list.pubkey);
    assert_eq!(rows.len(), 4);
    assert_eq!(rows[0]["code"], "own2");
    assert_eq!(rows[1]["code"], "own1");
    assert_eq!(rows[2]["kind"], "emojiSet");
    assert_eq!(rows[2]["address"], address);
    assert_eq!(rows[2]["title"], "Cats");
    assert_eq!(rows[2]["author"]["name"], "Set author");
    assert_eq!(rows[2]["count"], 1);
    assert_eq!(rows[2]["preview"][0]["url"], "https://images.test/cat.png");
    assert_eq!(rows[3]["address"], missing);
    assert_eq!(rows[3]["available"], false);
}
#[test]
fn management_direct_rows_and_set_references_stay_bounded() {
    let mut engine = Engine::new();
    let author = event(2, 1, 1, "", vec![]).pubkey;
    let tags = (0..4200)
        .map(|i| emoji(&format!("e{i}")))
        .chain((0..50).map(|i| vec!["a".into(), format!("30030:{author}:set{i}")]))
        .collect();
    let list = event(1, 10030, 10, "", tags);
    engine.store.insert(list.clone(), None);
    // Settings pages this list; one 800-row window holds only direct rows, which come first.
    let rows = view(&mut engine, &list.pubkey);
    assert_eq!(rows.len(), 800);
    assert!(rows.iter().all(|row| row["kind"] == "emoji"));
    let few = (0..3)
        .map(|i| emoji(&format!("f{i}")))
        .chain((0..50).map(|i| vec!["a".into(), format!("30030:{author}:set{i}")]))
        .collect();
    let list = event(3, 10030, 10, "", few);
    engine.store.insert(list.clone(), None);
    let rows = view(&mut engine, &list.pubkey);
    assert_eq!(rows.iter().filter(|row| row["kind"] == "emoji").count(), 3);
    assert_eq!(
        rows.iter().filter(|row| row["kind"] == "emojiSet").count(),
        32
    );
}
#[test]
fn set_inputs_share_nip19_validation_and_keep_a_valid_relay_hint() {
    let author = event(2, 1, 1, "", vec![]).pubkey;
    let naddr = encode_naddr(&AddressPointer {
        identifier: "cats".into(),
        pubkey: author.clone(),
        kind: 30030,
        relays: Some(vec![OTHER.into()]),
    })
    .expect("naddr");
    for reference in [
        naddr.clone(),
        format!("nostr:{naddr}"),
        format!("https://lkjstr.lkjsxc.com/a/{naddr}"),
    ] {
        let mut engine = Engine::new();
        configure(&mut engine, &[RELAY]);
        let owner = event(1, 10030, 10, "opaque", vec![]);
        request(
            &mut engine,
            "set",
            &owner.pubkey,
            json!({"type":"set","reference":reference}),
            true,
            NOW,
        );
        let draft = unsigned(settle(&mut engine, Some(&owner), NOW + 1));
        assert_eq!(
            draft.tags,
            vec![vec![
                "a".into(),
                format!("30030:{author}:cats"),
                OTHER.into()
            ]]
        );
    }
}
#[test]
fn custom_provenance_and_same_code_different_images_survive_editing() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY]);
    let old = event(1, 10030, 10, "opaque", vec![emoji("same")]);
    let address = format!("30030:{}:set", event(2, 1, 1, "", vec![]).pubkey);
    request(
        &mut engine,
        "add",
        &old.pubkey,
        json!({"type":"emoji","code":"same","url":"https://other.test/same.png","address":address}),
        true,
        NOW,
    );
    let draft = unsigned(settle(&mut engine, Some(&old), NOW + 1));
    assert_eq!(draft.tags.len(), 2);
    assert_eq!(draft.tags[1][2], "https://other.test/same.png");
    assert_eq!(draft.tags[1][3], address);
}
