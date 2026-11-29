#![allow(clippy::expect_used)]
#[path = "engine_emoji_own/support.rs"]
mod support;
use lkjstr_core::engine::{Engine, protocol::Output};
use serde_json::json;
use support::*;
#[test]
fn edit_refreshes_both_write_relays_before_merging_a_concurrent_addition() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY, OTHER]);
    let old = event(1, 10030, 10, "old", vec![emoji("old")]);
    let extension = vec!["unknown".into(), "retained".into()];
    let latest = event(
        1,
        10030,
        30,
        "encrypted opaque content",
        vec![emoji("old"), emoji("elsewhere"), extension.clone()],
    );
    engine.store.insert(old.clone(), None);
    request(&mut engine, "add", &old.pubkey, change("new"), true, NOW);
    assert!(
        !engine
            .drain()
            .iter()
            .any(|out| matches!(out, Output::Sign { .. }))
    );
    connected(&mut engine, NOW + 1);
    let mut withheld = None;
    for step in 1..=10 {
        let at = NOW + step * 100;
        engine.tick(at);
        assert!(
            !engine
                .drain()
                .iter()
                .any(|out| matches!(out, Output::Sign { .. }))
        );
        for (relay, frame) in routed(&mut engine)
            .into_iter()
            .filter(|(_, f)| f[0] == "REQ")
        {
            if frame[2]["kinds"] == json!([10030]) && relay == OTHER {
                withheld = Some(frame);
                continue;
            }
            if frame[2]["kinds"] == json!([10030]) {
                relay_event(&mut engine, &relay, &frame, &old, at + 1);
            }
            eose(&mut engine, &relay, &frame, at + 2);
        }
    }
    let frame = withheld.expect("second write relay read");
    relay_event(&mut engine, OTHER, &frame, &latest, NOW + 1100);
    eose(&mut engine, OTHER, &frame, NOW + 1101);
    engine.tick(NOW + 1200);
    let draft = unsigned(engine.drain());
    assert_eq!(draft.kind, 10030);
    assert_eq!(draft.content, "encrypted opaque content");
    assert_eq!(
        draft.tags,
        vec![emoji("old"), emoji("elsewhere"), extension, emoji("new")]
    );
}
#[test]
fn remove_and_inverse_undo_keep_unrelated_members_from_the_latest_list() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY]);
    connected(&mut engine, NOW);
    let old = event(1, 10030, 10, "opaque", vec![emoji("a"), emoji("b")]);
    engine.store.insert(old.clone(), None);
    request(&mut engine, "remove", &old.pubkey, change("a"), false, NOW);
    let draft = unsigned(settle(&mut engine, Some(&old), NOW + 1));
    assert_eq!(draft.tags, vec![emoji("b")]);
    finish(&mut engine, "remove", draft, NOW + 4000);
    engine.drain();
    let latest = event(1, 10030, 200, "new opaque", vec![emoji("c"), emoji("b")]);
    request(
        &mut engine,
        "undo",
        &old.pubkey,
        change("a"),
        true,
        NOW + 5000,
    );
    let draft = unsigned(settle(&mut engine, Some(&latest), NOW + 5001));
    assert_eq!(draft.tags, vec![emoji("c"), emoji("b"), emoji("a")]);
    assert_eq!(draft.content, "new opaque");
    assert_eq!(draft.created_at, 201);
}
#[test]
fn duplicate_refused_after_refresh_and_bad_shortcode_never_starts_lookup() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY]);
    connected(&mut engine, NOW);
    let old = event(1, 10030, 10, "", vec![emoji("a")]);
    request(
        &mut engine,
        "bad",
        &old.pubkey,
        change("bad code"),
        true,
        NOW,
    );
    error(engine.drain(), "invalid-emoji");
    request(&mut engine, "same", &old.pubkey, change("a"), true, NOW);
    error(settle(&mut engine, Some(&old), NOW + 1), "emoji-duplicate");
}
#[test]
fn editing_empty_list_requires_successful_remote_absence_and_has_a_deadline() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY]);
    connected(&mut engine, NOW);
    let owner = event(1, 1, 1, "owner", vec![]);
    request(
        &mut engine,
        "empty",
        &owner.pubkey,
        change("one"),
        true,
        NOW,
    );
    let draft = unsigned(settle(&mut engine, None, NOW + 1));
    assert_eq!(draft.tags, vec![emoji("one")]);
    engine.input(
        lkjstr_core::engine::protocol::Input::Signed {
            req: "empty".into(),
            event: None,
            error: Some("cancelled".into()),
        },
        NOW + 4000,
    );
    engine.drain();
    request(
        &mut engine,
        "silent",
        &owner.pubkey,
        change("two"),
        true,
        NOW + 5000,
    );
    engine.tick(NOW + 25001);
    error(engine.drain(), "list-not-loaded");
}
#[test]
fn new_list_during_signature_is_rejected_and_edits_serialize() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY]);
    connected(&mut engine, NOW);
    let old = event(1, 10030, 10, "", vec![emoji("a")]);
    request(&mut engine, "first", &old.pubkey, change("b"), true, NOW);
    request(&mut engine, "second", &old.pubkey, change("c"), true, NOW);
    error(engine.drain(), "list-edit-pending");
    let draft = unsigned(settle(&mut engine, Some(&old), NOW + 1));
    engine
        .store
        .insert(event(1, 10030, 300, "", vec![emoji("other")]), None);
    finish(&mut engine, "first", draft, NOW + 4000);
    error(engine.drain(), "stale-list");
}
#[test]
fn failed_delivery_retries_original_signature_only_while_it_is_current() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY]);
    connected(&mut engine, NOW);
    let old = event(1, 10030, 10, "", vec![]);
    request(&mut engine, "add", &old.pubkey, change("a"), true, NOW);
    let draft = unsigned(settle(&mut engine, Some(&old), NOW + 1));
    let published = finish(&mut engine, "add", draft, NOW + 4000);
    assert!(
        engine
            .drain()
            .iter()
            .any(|out| matches!(out,Output::PublishSigned{id,..} if *id==published.id))
    );
    connected(&mut engine, NOW + 4001);
    engine.network.message(
        RELAY,
        &json!(["OK", published.id, false, "blocked"]).to_string(),
        NOW + 4100,
    );
    engine.tick(NOW + 4200);
    engine.drain();
    routed(&mut engine);
    retry(&mut engine, "retry", &old.pubkey, &published.id, NOW + 4300);
    connected(&mut engine, NOW + 4301);
    assert!(
        routed(&mut engine)
            .iter()
            .any(|(_, frame)| frame[0] == "EVENT" && frame[1]["id"] == published.id)
    );
    assert!(
        !engine
            .drain()
            .iter()
            .any(|out| matches!(out, Output::Sign { .. }))
    );
    engine.store.insert(event(1, 10030, 300, "", vec![]), None);
    retry(&mut engine, "stale", &old.pubkey, &published.id, NOW + 4400);
    error(engine.drain(), "stale-list");
}
#[test]
fn invalid_signature_cannot_be_empty_list_evidence() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY]);
    let mut invalid = event(1, 10030, 10, "", vec![emoji("remote")]);
    invalid.content = "changed after signing".into();
    request(
        &mut engine,
        "invalid",
        &invalid.pubkey,
        change("new"),
        true,
        NOW,
    );
    assert!(
        !settle(&mut engine, Some(&invalid), NOW + 1)
            .iter()
            .any(|out| matches!(out, Output::Sign { .. }))
    );
    engine.tick(NOW + 20001);
    error(engine.drain(), "list-not-loaded");
}
#[test]
fn full_direct_list_refuses_another_addition_without_discarding_existing_entries() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY]);
    let old = event(
        1,
        10030,
        10,
        "opaque",
        (0..400).map(|i| emoji(&format!("e{i}"))).collect(),
    );
    request(&mut engine, "full", &old.pubkey, change("extra"), true, NOW);
    error(settle(&mut engine, Some(&old), NOW + 1), "too-large");
    assert_eq!(
        engine
            .store
            .replaceable(&old.pubkey, 10030)
            .expect("unchanged")
            .id,
        old.id
    );
}
