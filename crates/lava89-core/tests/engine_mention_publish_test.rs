#![allow(clippy::expect_used)]

mod engine_review_support;
use engine_review_support::{accept, event, output};
use lava89_core::engine::{Engine, wire::Session};
use lava89_protocol::{ProfilePointer, encode_note, encode_nprofile, encode_npub};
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
