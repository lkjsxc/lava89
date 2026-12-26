#![allow(clippy::expect_used)]
//! A NIP-96 server that converts a picture still knows it, and deletes it, by the hash it was sent with.
mod engine_review_support;
use engine_review_support::{accept, event, output};
use lava89_core::engine::{Engine, rows, wire::Session};
use lava89_protocol::{media_delete, upload};
use serde_json::{Value, json};

#[test]
fn a_converted_picture_is_deleted_by_the_hash_it_was_sent_with() {
    let sent = upload::hash(b"photo.jpg as sent");
    let kept = upload::hash(b"photo.webp as kept");
    for url in [
        "https://media.test/files/photo.webp".to_owned(),
        format!("https://media.test/api/{sent}.webp"),
    ] {
        let body = json!({"status":"success","nip94_event":{"tags":[
            ["url",url],["ox",sent],["x",kept],["m","image/webp"]]}});
        let media =
            upload::uploaded(&body.to_string(), "image/jpeg", &sent, false).expect("uploaded");
        let me = event(1, 1, "me", vec![]).pubkey;
        let (mut session, mut engine) = (Session::default(), Engine::new());
        accept(
            &mut session,
            &mut engine,
            json!({"t":"act","req":"post","action":{"a":"publish","as":me,
                "what":{"k":"note","draft":{"text":"photo","media":[media]}}}}),
            1000,
        );
        let frames = output(&mut session, &mut engine);
        let sign = frames.iter().find(|f| f["t"] == "sign").expect("sign");
        let unsigned: Value =
            serde_json::from_str(sign["event"].as_str().expect("event")).expect("JSON");
        let tags = serde_json::from_value(unsigned["tags"].clone()).expect("tags");
        let note = event(1, 2, unsigned["content"].as_str().expect("content"), tags);
        let row = rows::row(&engine.store, &note, None, 0);
        let hash = row.content.iter().find_map(|s| match s {
            rows::Segment::Media { sha256, .. } => sha256.clone(),
            _ => None,
        });
        assert_eq!(hash.as_deref(), Some(sent.as_str()), "{url}");
        assert_eq!(
            media_delete::nip96_target(
                &media_delete::media_url(&url).expect("url"),
                "https://media.test/api",
                &hash.expect("hash"),
            ),
            Some(format!("https://media.test/api/{sent}"))
        );
    }
}
