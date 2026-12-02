use super::{MAX_PER_ROW, attach, standalone};
use crate::engine::{Engine, rows::Segment};
use lava89_protocol::{
    EventTemplate, NostrEvent, SecretKeyBytes, encode_note, finalize_event, generate_secret_key,
};
use serde_json::json;

fn text(text: &str) -> Segment {
    Segment::Text { text: text.into() }
}
fn quote() -> Segment {
    Segment::Quote {
        id: "a".repeat(64),
        row: None,
        reference: None,
    }
}
fn event(key: &SecretKeyBytes, content: &str) -> NostrEvent {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 3,
            kind: 1,
            content: content.into(),
            tags: vec![],
        },
        key,
    )
    .unwrap_or_else(|_| unreachable!())
}

#[test]
fn a_reference_alone_on_its_line_is_a_card_and_one_inside_a_sentence_is_also_a_link() {
    assert!(standalone(&[quote()], 0));
    assert!(standalone(&[text("Look\n"), quote()], 1));
    assert!(standalone(&[text("Look\n  "), quote(), text(" \nmore")], 1));
    assert!(standalone(&[quote(), quote()], 0));
    assert!(!standalone(&[text("see "), quote()], 1));
    assert!(!standalone(&[quote(), text(" is good")], 0));
    assert!(!standalone(&[text("a\n"), quote(), text(" and\nb")], 1));
    assert!(standalone(&[text("a\n"), quote(), text("\nb")], 1));
}

#[test]
fn a_reference_carries_its_target_post_or_the_truth_about_it() {
    let mut engine = Engine::new();
    let key = generate_secret_key();
    let target = event(&key, "A walk by the river");
    let known = encode_note(&target.id).unwrap_or_default();
    engine.store.insert(target.clone(), None);
    let absent = encode_note(&"b".repeat(64)).unwrap_or_default();
    let mut row = json!({"segments":[
        {"k":"text","text":"see "},
        {"k":"ref","bech32":known,"text":"Note"},
        {"k":"ref","bech32":absent,"text":"Note"},
    ]});
    attach(&mut row, &engine, None, None);
    let ok = &row["segments"][1]["quote"];
    assert_eq!(ok["state"], "ok");
    assert_eq!(ok["id"], target.id);
    assert_eq!(ok["segments"][0]["text"], "A walk by the river");
    assert_ne!(row["segments"][2]["quote"]["state"], "ok");
    assert_eq!(row["segments"][2]["quote"]["id"], "b".repeat(64));
}

#[test]
fn only_a_bounded_number_of_references_carry_a_target() {
    let engine = Engine::new();
    let id = encode_note(&"c".repeat(64)).unwrap_or_default();
    let many: Vec<_> = (0..MAX_PER_ROW + 3)
        .map(|_| json!({"k":"ref","bech32":id,"text":"Note"}))
        .collect();
    let mut row = json!({"segments":many});
    attach(&mut row, &engine, None, None);
    let given = row["segments"].as_array().map_or(0, |list| {
        list.iter().filter(|s| s.get("quote").is_some()).count()
    });
    assert_eq!(given, MAX_PER_ROW);
}

#[test]
fn a_quote_written_in_the_text_keeps_its_place_and_a_tag_alone_has_none() {
    let mut engine = Engine::new();
    let key = generate_secret_key();
    let target = event(&key, "A walk by the river");
    engine.store.insert(target.clone(), None);
    let known = encode_note(&target.id).unwrap_or_default();
    let absent = encode_note(&"b".repeat(64)).unwrap_or_default();
    let tagged = "d".repeat(64);
    let note = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 4,
            kind: 1,
            content: format!("First\nnostr:{known}\nthen nostr:{absent} here\nlast"),
            tags: vec![vec!["q".into(), tagged.clone()]],
        },
        &key,
    )
    .unwrap_or_else(|_| unreachable!());
    let row =
        crate::engine::rows::row_with_lists(&engine.store, &note, None, 0, &engine.private_lists);
    let (segments, _, quotes) = super::super::note::parts(&row, &engine.store, false);
    let texts: Vec<_> = segments
        .iter()
        .map(|s| s["k"].as_str().unwrap_or(""))
        .collect();
    // The card alone on its line leaves the words; the one in a sentence stays as a link there.
    assert_eq!(texts, ["text", "text", "ref", "text"]);
    assert_eq!(quotes[0]["id"], target.id);
    assert_eq!(quotes[0]["place"], 1);
    assert_eq!(quotes[1]["id"], "b".repeat(64));
    assert_eq!(quotes[1]["place"], 3);
    assert_eq!(quotes[2]["id"], tagged);
    assert!(quotes[2].get("place").is_none());
}
