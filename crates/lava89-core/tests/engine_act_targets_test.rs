mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{Engine, protocol::Output, wire::Session};
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};
use serde_json::{Value, json};

fn publication(engine: &mut Engine, account: &str, what: Value) -> Test<UnsignedNostrEvent> {
    let mut session = Session::default();
    input(
        &mut session,
        engine,
        json!({"t":"act","req":"publish","action":{"a":"publish","as":account,"what":what}}),
        100_000,
    )?;
    engine
        .drain()
        .into_iter()
        .find_map(|o| match o {
            Output::Sign { event, .. } => Some(event),
            _ => None,
        })
        .ok_or_else(|| "expected unsigned publication".into())
}

#[test]
fn act_target_publications_use_exact_event_and_generic_repost_content() -> Test {
    let note = event(1, 1, 1, "note", vec![])?;
    let reader = event(2, 1, 1, "reader", vec![])?;
    for kind in [6, 7, 16] {
        let target = act(3, 2, kind, "+", &note)?;
        for action in ["reaction", "repost"] {
            let mut engine = Engine::new();
            put(&mut engine, &[&note, &target]);
            let unsigned = publication(
                &mut engine,
                &reader.pubkey,
                json!({"k":action,"id":target.id,"emoji":"⭐"}),
            )?;
            assert_eq!(unsigned.kind, if action == "reaction" { 7 } else { 16 });
            assert!(unsigned.tags.contains(&vec!["e".into(), target.id.clone()]));
            assert!(
                unsigned
                    .tags
                    .contains(&vec!["p".into(), target.pubkey.clone()])
            );
            assert!(unsigned.tags.contains(&vec!["k".into(), kind.to_string()]));
            assert!(!unsigned.tags.contains(&vec!["e".into(), note.id.clone()]));
            if action == "reaction" {
                assert_eq!(unsigned.content, "⭐");
            } else {
                let embedded: NostrEvent = serde_json::from_str(&unsigned.content)?;
                assert_eq!(embedded.id, target.id);
                assert_eq!(embedded.sig, target.sig);
            }
        }
    }
    Ok(())
}

#[test]
fn act_target_undo_uses_only_readers_own_matching_events() -> Test {
    let note = event(1, 1, 1, "note", vec![])?;
    for kind in [6, 7, 16] {
        let target = act(3, 2, kind, "+", &note)?;
        for (kind, what) in [(7, "reaction"), (16, "repost")] {
            let own = act(2, 3, kind, "+", &target)?;
            let another = act(4, 3, kind, "+", &target)?;
            let on_note = act(2, 4, kind, "+", &note)?;
            let mut engine = Engine::new();
            put(&mut engine, &[&note, &target, &own, &another, &on_note]);
            let unsigned = publication(
                &mut engine,
                &own.pubkey,
                json!({"k":"delete","id":target.id,"of":what}),
            )?;
            assert_eq!(unsigned.kind, 5);
            let ids: Vec<_> = unsigned
                .tags
                .iter()
                .filter(|tag| tag.first().is_some_and(|s| s == "e"))
                .filter_map(|tag| tag.get(1))
                .collect();
            assert_eq!(ids, vec![&own.id]);
        }
    }
    Ok(())
}

#[test]
fn missing_target_has_no_signing_fallback() -> Test {
    let mut engine = Engine::new();
    let reader = event(2, 1, 1, "reader", vec![])?;
    for kind in ["reaction", "repost"] {
        let mut session = Session::default();
        let msg = serde_json::from_value(
            json!({"t":"act","req":"missing","action":{"a":"publish","as":reader.pubkey,"what":{"k":kind,"id":"af".repeat(32),"emoji":"+"}}}),
        )?;
        assert!(matches!(session.input(msg, &engine), Err((_, "not-found"))));
    }
    assert!(engine.drain().is_empty());
    Ok(())
}

#[test]
fn grouped_act_refs_align_and_keep_independent_reader_state() -> Test {
    let note = event(1, 1, 1, "note", vec![])?;
    let target = act(1, 2, 7, "+", &note)?;
    let a = act(2, 3, 7, "⭐", &target)?;
    let b = act(3, 4, 7, "⭐", &target)?;
    let c = act(4, 5, 7, "⭐", &target)?;
    let mine = act(1, 6, 7, "🎉", &c)?;
    let repost = act(1, 7, 16, "", &c)?;
    let mut engine = Engine::new();
    put(&mut engine, &[&note, &target, &a, &b, &c, &mine, &repost]);
    let mut session = Session::default();
    open(&mut session, &mut engine, "news", news(&note.pubkey), 0)?;
    let row = row(
        &output(&mut session, &mut engine)?,
        &format!("notification:reaction:{}:⭐", target.id),
    )?;
    assert_eq!(row["target"]["act"]["id"], target.id);
    assert_eq!(row["target"]["act"]["eventKind"], 7);
    assert_eq!(row["target"]["act"]["counts"]["reactions"], 3);
    for (index, event) in [&c, &b, &a].iter().enumerate() {
        assert_eq!(row["acts"][index]["id"], event.id);
        assert_eq!(row["actors"][index]["pubkey"], event.pubkey);
    }
    assert_eq!(row["acts"][0]["counts"], json!({"reactions":1,"reposts":1}));
    assert_eq!(row["acts"][0]["mine"]["reposted"], true);
    assert_eq!(row["acts"][0]["reactions"][0]["mine"], true);
    assert_eq!(row["acts"][0]["reactions"][0]["emoji"], "🎉");
    assert_eq!(engine.store.counts(&note.id), (0, 0, 1));
    Ok(())
}
