#![allow(clippy::expect_used)]

mod engine_review_support;
use engine_review_support::{accept, event, output};
use lava89_core::engine::{Engine, wire::Session};
use lava89_protocol::{
    AddressPointer, ProfilePointer, encode_naddr, encode_note, encode_nprofile, encode_npub,
};
use serde_json::{Value, json};

#[test]
fn draft_paste_preserves_plain_addresses_without_recipients() {
    let sender = event(1, 1, "sender", vec![]).pubkey;
    let recipient = event(2, 1, "recipient", vec![]).pubkey;
    let hint = "wss://profile-relay.example/";
    let npub = encode_npub(&recipient).expect("npub");
    let nprofile = encode_nprofile(&ProfilePointer {
        pubkey: recipient.clone(),
        relays: Some(vec![hint.into()]),
    })
    .expect("nprofile");
    let invalid = format!("{npub}0");
    let url_only = encode_npub(&sender).expect("unrelated npub");
    let url = format!("https://example.test/({url_only})?profile={npub}");
    let note = encode_note(&"44".repeat(32)).expect("note");
    let untouched = format!("{invalid} {url} {url_only}/path npub1unfinished {note}");
    let text = format!("🌿 ({npub}), \"{nprofile}\". nostr:{nprofile} {untouched}");
    let expected = text.clone();
    let mut session = Session::default();
    let mut engine = Engine::new();
    accept(
        &mut session,
        &mut engine,
        json!({
            "t": "act", "req": "paste", "action": {
                "a": "publish", "as": sender, "what": {"k": "note", "draft": {"text": text}}
            }
        }),
        1000,
    );
    let frames = output(&mut session, &mut engine);
    let sign = frames
        .iter()
        .find(|frame| frame["t"] == "sign")
        .expect("sign");
    let unsigned: Value =
        serde_json::from_str(sign["event"].as_str().expect("event")).expect("JSON");
    assert_eq!(unsigned["content"], expected);
    let recipients: Vec<_> = unsigned["tags"]
        .as_array()
        .expect("tags")
        .iter()
        .filter(|tag| tag[0] == "p")
        .cloned()
        .collect();
    assert!(recipients.is_empty());
}

#[test]
fn selected_addresses_are_exact_and_deduped_with_picker() {
    let sender = event(1, 1, "sender", vec![]).pubkey;
    let recipient = event(2, 1, "recipient", vec![]).pubkey;
    let other = event(3, 1, "other", vec![]).pubkey;
    let npub = encode_npub(&recipient).expect("npub");
    let nprofile = encode_nprofile(&ProfilePointer {
        pubkey: recipient.clone(),
        relays: None,
    })
    .expect("profile");
    let other_npub = encode_npub(&other).expect("other");
    let text = format!("😀 {npub} nostr:{nprofile} @Recipient {other_npub} #Topic :party:");
    let prefixed = format!("nostr:{nprofile}");
    let ranges = [
        npub.as_str(),
        prefixed.as_str(),
        "@Recipient",
        other_npub.as_str(),
    ];
    let selected: Vec<_> = ranges.iter().map(|label| {
        let byte = text.find(*label).expect("label");
        let start = text[..byte].encode_utf16().count();
        json!({"start":start,"end":start+label.encode_utf16().count(),"label":label,"pubkey":recipient})
    }).collect();
    let mut session = Session::default();
    let mut engine = Engine::new();
    accept(
        &mut session,
        &mut engine,
        json!({
            "t":"act","req":"selected","action":{"a":"publish","as":sender,
            "what":{"k":"note","draft":{"text":text,"mentions":selected,
            "emoji":[{"code":"party","url":"https://example.test/party.png"}]}}}
        }),
        1000,
    );
    let frames = output(&mut session, &mut engine);
    let sign = frames.iter().find(|f| f["t"] == "sign").expect("sign");
    let unsigned: Value =
        serde_json::from_str(sign["event"].as_str().expect("event")).expect("JSON");
    assert_eq!(
        unsigned["content"],
        text.replace("@Recipient", &format!("nostr:{npub}"))
    );
    let tags = unsigned["tags"].as_array().expect("tags");
    assert_eq!(
        tags.iter().filter(|tag| tag[0] == "p").collect::<Vec<_>>(),
        [&json!(["p", recipient])]
    );
    assert!(tags.contains(&json!(["t", "topic"])));
    assert!(tags.contains(&json!(["emoji", "party", "https://example.test/party.png"])));
}

/// The tags called `name` on the note that would be signed for this typed text.
fn typed(text: &str, name: &str) -> Vec<Value> {
    let sender = event(1, 1, "sender", vec![]).pubkey;
    let (mut session, mut engine) = (Session::default(), Engine::new());
    accept(
        &mut session,
        &mut engine,
        json!({"t":"act","req":"typed","action":{"a":"publish","as":sender,
            "what":{"k":"note","draft":{"text":text}}}}),
        1000,
    );
    let frames = output(&mut session, &mut engine);
    let sign = frames.iter().find(|f| f["t"] == "sign").expect("sign");
    let unsigned: Value =
        serde_json::from_str(sign["event"].as_str().expect("event")).expect("JSON");
    let tags = unsigned["tags"].as_array().expect("tags");
    tags.iter().filter(|tag| tag[0] == name).cloned().collect()
}

#[test]
fn typed_hashtags_end_at_japanese_punctuation_and_start_after_a_bracket() {
    for (text, expected) in [
        ("#nostr、はじめました", vec!["nostr"]),
        ("#東京、#大阪 に行く", vec!["東京", "大阪"]),
        ("今日の話題「#Nostr」です", vec!["nostr"]),
        ("Meetup tonight (#nostr)", vec!["nostr"]),
        (
            "#node.js #スーパー・マリオ",
            vec!["node.js", "スーパー・マリオ"],
        ),
        ("[top](#top) https://example.test/a#b", vec![]),
    ] {
        let expected: Vec<_> = expected.iter().map(|tag| json!(["t", tag])).collect();
        assert_eq!(typed(text, "t"), expected, "{text}");
    }
}

#[test]
fn a_typed_article_address_is_quoted_once() {
    let author = event(2, 1, "author", vec![]).pubkey;
    let hint = "wss://relay.example";
    let naddr = encode_naddr(&AddressPointer {
        pubkey: author.clone(),
        identifier: "hello".into(),
        kind: 30023,
        relays: Some(vec![hint.into()]),
    })
    .expect("naddr");
    let text = format!("この記事おすすめ nostr:{naddr} もう一度 nostr:{naddr}");
    assert_eq!(
        typed(&text, "q"),
        [json!(["q", format!("30023:{author}:hello"), hint])]
    );
}

#[test]
fn an_article_address_tag_adds_no_missing_note_card() {
    let author = event(2, 1, "author", vec![]).pubkey;
    let naddr = encode_naddr(&AddressPointer {
        pubkey: author.clone(),
        identifier: "hello".into(),
        kind: 30023,
        relays: None,
    })
    .expect("naddr");
    let quoted = |tags| {
        let note = event(5, 1, &format!("この記事おすすめ nostr:{naddr}"), tags);
        let (mut session, mut engine) = (Session::default(), Engine::new());
        engine.store.insert(note.clone(), None);
        let query = json!({"source":"profile","pubkey":note.pubkey,"account":note.pubkey});
        accept(
            &mut session,
            &mut engine,
            json!({"t":"open","sub":"s","query":query}),
            0,
        );
        accept(
            &mut session,
            &mut engine,
            json!({"t":"window","sub":"s","anchor":"top","before":0,"after":20}),
            0,
        );
        let out = output(&mut session, &mut engine);
        let rows = out.iter().rev().find(|r| r["t"] == "rows").expect("rows");
        let rows = rows["rows"].as_array().expect("rows");
        let row = rows.iter().find(|r| r["kind"] == "note").expect("note");
        row["quotes"].clone()
    };
    let address = format!("30023:{author}:hello");
    assert_eq!(quoted(vec![vec!["q".into(), address]]), quoted(vec![]));
}
