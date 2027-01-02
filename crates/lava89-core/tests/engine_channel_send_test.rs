#![allow(clippy::expect_used)]
//! A channel message or edit no relay took leaves no copy beside its retry, and the channel
//! itself is never the message a channel message answers.
mod engine_review_support;
use engine_review_support::{RELAY, accept, frames, output};
use lava89_core::engine::{Engine, protocol, wire};
use lava89_protocol::{
    EventTemplate, NostrEvent, SecretKeyBytes, UnsignedNostrEvent, finalize_event,
    generate_secret_key,
};
use serde_json::{Value, json};

fn signed(
    key: &SecretKeyBytes,
    at: u64,
    kind: u64,
    text: &str,
    tags: Vec<Vec<String>>,
) -> NostrEvent {
    let template = EventTemplate {
        pubkey: None,
        created_at: at,
        kind,
        content: text.into(),
        tags,
    };
    finalize_event(&template, key).expect("fixture")
}

/// Signs and sends one action, then has the relay answer it; the action's result.
fn act(
    s: &mut wire::Session,
    e: &mut Engine,
    key: &SecretKeyBytes,
    action: Value,
    now: u64,
    accepted: bool,
) -> Value {
    accept(s, e, json!({"t":"act","req":"act","action":action}), now);
    let ask = output(s, e)
        .into_iter()
        .find(|m| m["t"] == "sign")
        .expect("sign");
    let unsigned: UnsignedNostrEvent =
        serde_json::from_str(ask["event"].as_str().expect("event")).expect("unsigned");
    let event = signed(
        key,
        unsigned.created_at,
        unsigned.kind,
        &unsigned.content,
        unsigned.tags,
    );
    let text = serde_json::to_string(&event).expect("json");
    accept(s, e, json!({"t":"signed","req":"act","event":text}), now);
    e.network.connected(RELAY, now + 1);
    e.tick(now + 2);
    assert!(
        frames(e)
            .iter()
            .any(|f| f[0] == "EVENT" && f[1]["id"] == event.id)
    );
    let reason = if accepted { "" } else { "blocked: no" };
    let ok = json!(["OK", event.id, accepted, reason]).to_string();
    e.network.message(RELAY, &ok, now + 3);
    e.tick(now + 4);
    output(s, e)
        .into_iter()
        .find(|m| m["t"] == "result")
        .expect("result")
}

fn rows(e: &mut Engine, query: Value) -> Vec<Value> {
    let mut s = wire::Session::default();
    let open = json!({"t":"open","sub":"rows","query":query});
    accept(&mut s, e, open, 200_000);
    output(&mut s, e)
        .into_iter()
        .find(|m| m["t"] == "rows")
        .expect("rows")["rows"]
        .as_array()
        .expect("array")
        .clone()
}

#[test]
fn a_refused_message_or_edit_leaves_no_copy_beside_its_retry() {
    let key = generate_secret_key();
    let channel = signed(&key, 1, 40, r#"{"name":"Room"}"#, vec![]);
    let me = channel.pubkey.clone();
    let mut e = Engine::new();
    let mut s = wire::Session::default();
    e.store.insert(channel.clone(), Some(RELAY));
    let relays = vec![RELAY.into()];
    e.input(protocol::Input::Configure { relays }, 1000);
    let say = json!({"a":"publish","as":me,"what":{"k":"note","draft":{"text":"hello","channel":channel.id}}});
    let edit = json!({"a":"channel.save","as":me,"id":channel.id,"channel":{"name":"Renamed"}});
    let view = json!({"source":"channel","id":channel.id,"account":me});

    assert_eq!(
        act(&mut s, &mut e, &key, edit.clone(), 10_000, false)["ok"],
        false
    );
    assert_eq!(
        act(&mut s, &mut e, &key, say.clone(), 20_000, false)["ok"],
        false
    );
    let refused = rows(&mut e, view.clone());
    assert_eq!(refused.len(), 1, "only the channel's header");
    assert_eq!(refused[0]["name"], "Room");

    assert_eq!(act(&mut s, &mut e, &key, edit, 30_000, true)["ok"], true);
    assert_eq!(act(&mut s, &mut e, &key, say, 40_000, true)["ok"], true);
    let sent = rows(&mut e, view);
    assert_eq!(sent.len(), 2, "the retry is the only copy");
    assert_eq!(sent[0]["name"], "Renamed");
    let kept = e.pending.batch();
    for kind in [41, 42] {
        assert_eq!(kept.iter().filter(|event| event.kind == kind).count(), 1);
    }
}

#[test]
fn a_channel_marked_as_root_and_reply_is_not_an_answered_message() {
    let key = generate_secret_key();
    let channel = signed(&key, 1, 40, r#"{"name":"Room"}"#, vec![]);
    let tag = |marker: &str| {
        vec![
            "e".into(),
            channel.id.clone(),
            RELAY.into(),
            marker.to_owned(),
        ]
    };
    let message = signed(&key, 2, 42, "hello", vec![tag("root"), tag("reply")]);
    let mut e = Engine::new();
    e.store.insert(channel.clone(), None);
    e.store.insert(message.clone(), None);
    let feed = rows(
        &mut e,
        json!({"source":"channel","id":channel.id,"replies":false}),
    );
    assert_eq!(feed.len(), 2, "a top-level message is no reply");
    assert!(feed[1].get("replyTo").is_none());
    let thread = rows(&mut e, json!({"source":"thread","id":message.id}));
    assert_eq!(thread.len(), 1, "the channel is no ancestor");
}

#[test]
fn malformed_metadata_does_not_erase_the_valid_tie_winner() {
    let key = generate_secret_key();
    let channel = signed(&key, 1, 40, r#"{"name":"Original"}"#, vec![]);
    let update = |at, text| {
        signed(
            &key,
            at,
            41,
            text,
            vec![vec!["e".into(), channel.id.clone()]],
        )
    };
    let mut e = Engine::new();
    e.store.insert(channel.clone(), None);
    let mut pair = [update(2, r#"{"name":"A"}"#), update(2, r#"{"name":"B"}"#)];
    pair.sort_by_key(|x| x.id.clone());
    let expected: Value = serde_json::from_str(&pair[0].content).expect("fixture");
    for event in pair.into_iter().chain([update(3, "{"), update(4, "null")]) {
        e.store.insert(event, None);
    }
    let q = json!({"source":"channel","id":channel.id});
    assert_eq!(rows(&mut e, q)[0]["name"], expected["name"]);
}
