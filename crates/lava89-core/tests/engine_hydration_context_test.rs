#![allow(clippy::expect_used)]
//! Referenced authors must hydrate even when only their parent matches the feed.
mod engine_review_support;
use engine_review_support::{RELAY, event, frames};
use lava89_core::engine::{
    Engine,
    protocol::{Input, Output, Query, Source},
};
use lava89_protocol::encode_note;
use serde_json::json;
use std::collections::BTreeSet;

const NOW: u64 = 200_000;

#[test]
fn tag_and_inline_targets_hydrate_outside_the_parent_hashtag_feed() {
    for inline in [false, true] {
        let mut engine = Engine::new();
        engine.input(
            Input::Configure {
                relays: vec![RELAY.into()],
            },
            NOW,
        );
        let reply = event(100, 1, "reply target outside the feed", vec![]);
        let quote = event(100, 1, "tagged quote outside the feed", vec![]);
        let uri_target = event(100, 1, "inline quote outside the feed", vec![]);
        let content = if inline {
            format!(
                "parent nostr:{}",
                encode_note(&uri_target.id).expect("inline note")
            )
        } else {
            "plain parent text without URI punctuation".into()
        };
        let parent = event(
            101,
            1,
            &content,
            vec![
                vec!["t".into(), "hydration-scope".into()],
                vec!["e".into(), reply.id.clone(), "".into(), "reply".into()],
                vec!["q".into(), quote.id.clone()],
            ],
        );
        let parent_id = parent.id.clone();
        let mut expected = BTreeSet::from([
            parent.pubkey.clone(),
            reply.pubkey.clone(),
            quote.pubkey.clone(),
        ]);
        if inline {
            expected.insert(uri_target.pubkey.clone());
        }
        // The unused URI target remains resident in the tag-only case. Its
        // author must not enter hydration merely because it is cached.
        for note in [reply, quote, uri_target, parent] {
            engine.store.insert(note, Some(RELAY));
        }
        engine.input(
            Input::Open {
                sub: "scope".into(),
                query: Query {
                    source: Source::Hashtag,
                    target: Some("hydration-scope".into()),
                    ..Default::default()
                },
            },
            NOW,
        );
        assert!(
            engine.drain().iter().any(|out| {
                matches!(out, Output::Rows { sub, items, .. }
                    if sub == "scope" && items.len() == 1 && items[0].id == parent_id)
            }),
            "only the parent may match the feed: inline={inline}"
        );

        engine.network.connected(RELAY, NOW + 1);
        let mut actual = BTreeSet::new();
        for elapsed in [75, 200, 400] {
            engine.network.tick(NOW + elapsed);
            for frame in frames(&mut engine).into_iter().filter(|f| f[0] == "REQ") {
                for filter in frame.as_array().expect("REQ").iter().skip(2) {
                    if filter["kinds"] == json!([0]) {
                        actual.extend(
                            filter["authors"]
                                .as_array()
                                .expect("profile authors")
                                .iter()
                                .map(|author| author.as_str().expect("author key").to_owned()),
                        );
                    }
                }
                engine.network.message(
                    RELAY,
                    &json!(["EOSE", frame[1]]).to_string(),
                    NOW + elapsed + 1,
                );
            }
        }
        assert_eq!(
            actual, expected,
            "referenced author hydration: inline={inline}"
        );
    }
}
