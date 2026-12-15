use super::*;
use crate::{
    engine::protocol::{Delivery, Input, Query, Source},
    store::Store,
};
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};
const KEY: &str = "f357a321-11f1-4f81-8ba1-ed44295a04b3";
const OTHER: &str = "a357a321-11f1-4f81-8ba1-ed44295a04b3";
const RELAY: &str = "wss://loopback.test/";
type TestResult = Result<(), Box<dyn std::error::Error>>;

fn fixture(tags: Vec<Vec<String>>) -> Result<(Engine, NostrEvent), &'static str> {
    let mut engine = Engine::new();
    engine.network.note_outbox.enabled = true;
    engine.network.configure(vec![RELAY.into()], 0);
    Ok((engine, signed(&generate_secret_key(), 1, 1, tags)?))
}
fn signed(
    key: &lava89_protocol::SecretKeyBytes,
    kind: u64,
    created_at: u64,
    tags: Vec<Vec<String>>,
) -> Result<NostrEvent, &'static str> {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at,
            kind,
            content: "signed local body".into(),
            tags,
        },
        key,
    )
    .map_err(|_| "fixture")
}

fn sign(engine: &mut Engine, event: &NostrEvent, key: &str) {
    engine.signing.insert(
        "send".into(),
        Signing {
            event: UnsignedNostrEvent {
                pubkey: event.pubkey.clone(),
                kind: 1,
                created_at: event.created_at,
                tags: event.tags.clone(),
                content: event.content.clone(),
            },
            deadline: 60_000,
            replaceable_base_id: None,
            follow_selection: None,
            note_key: Some(key.into()),
        },
    );
    engine.accept_signature("send".into(), Some(event.clone()), None, 1, || {});
}
fn accepted() -> Delivery {
    Delivery {
        relay: RELAY.into(),
        state: "accepted".into(),
        message: None,
    }
}
#[test]
fn pending_and_accepted_are_held_without_a_view_or_an_echo() -> TestResult {
    let (mut engine, event) = fixture(vec![])?;
    engine.store = Store::with_caps(3, 3).weight_retention();
    sign(&mut engine, &event, KEY);
    assert!(engine.network.note_outbox.pending(&event.id));
    for round in 0..2 {
        let access = engine.durable_retention_observation(3);
        assert!(access.held.contains(&event.id));
        for n in 1..=6 {
            let extra = signed(&generate_secret_key(), 1, 100 + n + round * 10, vec![])?;
            engine.store.insert_deferred(extra, None);
        }
        engine.trim_store();
        assert!(
            engine
                .store
                .lease(&event.id)
                .is_some_and(|l| l.matches(&event))
        );
        assert!(engine.store.len() <= 3);
        engine
            .network
            .note_outbox
            .accepted(&event.id, &[accepted()], 3);
    }
    engine.input(
        Input::Open {
            sub: "head".into(),
            query: Query {
                source: Source::Home,
                account: Some(event.pubkey.clone()),
                ..Default::default()
            },
        },
        4,
    );
    assert_eq!(
        engine.views["head"]
            .rows
            .iter()
            .filter(|row| row.id == event.id)
            .count(),
        1
    );
    Ok(())
}

#[test]
fn invalid_or_expired_signature_cannot_stage_a_note() -> TestResult {
    for deadline in ["never", "0"] {
        let (mut engine, event) = fixture(vec![vec!["expiration".into(), deadline.into()]])?;
        sign(&mut engine, &event, KEY);
        assert!(engine.store.get(&event.id).is_none());
        assert!(!engine.tentative_notes.contains(&event.id));
        assert!(!engine.network.note_outbox.pending(&event.id));
        assert!(!engine.network.publications.contains_key(&event.id));
        assert!(
            engine
                .drain()
                .iter()
                .any(|out| matches!(out,Output::Error{req:Some(req),..} if req=="send"))
        );
    }
    Ok(())
}
#[test]
fn repeated_same_id_preserves_the_settled_draft_key() -> TestResult {
    let (mut engine, event) = fixture(vec![])?;
    sign(&mut engine, &event, KEY);
    engine
        .network
        .note_outbox
        .accepted(&event.id, &[accepted()], 3);
    engine.network.cancel_publication(&event.id);
    sign(&mut engine, &event, OTHER);
    assert!(engine.note_key_known(&event.pubkey, KEY));
    assert!(!engine.note_key_known(&event.pubkey, OTHER));
    assert!(!engine.network.note_outbox.pending(&event.id));
    Ok(())
}
#[test]
fn retry_cannot_make_an_existing_row_tentative_again() -> TestResult {
    let (mut engine, event) = fixture(vec![])?;
    engine.store.insert(event.clone(), None);
    engine
        .network
        .note_outbox
        .stage(&event, Some(KEY.into()), &[], 0);
    let checkpoint = engine.network.note_outbox.snapshot().ok_or("checkpoint")?;
    engine
        .network
        .commit_note_checkpoint(checkpoint.revision, 1);
    engine
        .network
        .note_outbox
        .finished(&event.id, &[], &[], false, 1);
    engine.resume_signed_notes(10_000);
    assert!(!engine.tentative_notes.contains(&event.id));
    engine.discard_signed_note(&event.pubkey, KEY, 10_001);
    assert!(engine.store.lease(&event.id).is_some());
    Ok(())
}

#[test]
fn restart_and_canonical_redirect_restore_only_the_verified_winner() -> TestResult {
    let (mut engine, _) = fixture(vec![])?;
    let key = generate_secret_key();
    let event = signed(&key, 1, 1, vec![])?;
    sign(&mut engine, &event, KEY);
    let checkpoint = engine.network.note_outbox.snapshot().ok_or("snapshot")?;
    let raw = &checkpoint.rows[0].1;
    let (mut restarted, _) = fixture(vec![])?;
    assert!(restarted.network.note_outbox.restore(&event.pubkey, raw));
    restarted.restore_note_bodies();
    assert!(
        restarted
            .store
            .lease(&event.id)
            .is_some_and(|l| l.matches(&event))
    );
    let original = signed(&key, 1, 2, vec![])?;
    let (mut follower, _) = fixture(vec![])?;
    sign(&mut follower, &original, KEY);
    follower.follow_note_checkpoint(&original.id, raw);
    assert!(follower.store.lease(&event.id).is_some());
    assert!(follower.store.lease(&original.id).is_none());
    assert!(!follower.network.note_outbox.pending(&original.id));
    restarted
        .network
        .note_outbox
        .accepted(&event.id, &[accepted()], 1);
    restarted.network.now = 1 + 600_000;
    assert!(
        !restarted
            .durable_retention_observation(3)
            .held
            .contains(&event.id)
    );
    Ok(())
}

#[test]
fn unavailable_capacity_cannot_start_delivery() -> TestResult {
    for store in [Store::with_caps(0, 1), Store::new(3).with_byte_cap(8)] {
        let (mut engine, event) = fixture(vec![])?;
        engine.store = store.weight_retention();
        sign(&mut engine, &event, KEY);
        assert!(!engine.tentative_notes.contains(&event.id));
        assert!(!engine.network.note_outbox.pending(&event.id));
        assert!(!engine.network.publications.contains_key(&event.id));
    }
    Ok(())
}

#[test]
fn an_earlier_deletion_prevents_both_admission_and_recovery() -> TestResult {
    let (mut engine, _) = fixture(vec![])?;
    let key = generate_secret_key();
    let event = signed(&key, 1, 1, vec![])?;
    let deletion = signed(&key, 5, 2, vec![vec!["e".into(), event.id.clone()]])?;
    engine.store.insert(deletion, None);
    sign(&mut engine, &event, KEY);
    assert!(engine.store.lease(&event.id).is_none());
    assert!(!engine.network.note_outbox.pending(&event.id));
    assert!(!engine.network.publications.contains_key(&event.id));
    engine
        .network
        .note_outbox
        .stage(&event, Some(KEY.into()), &[], 0);
    engine.restore_note_bodies();
    assert!(!engine.network.note_outbox.pending(&event.id));
    assert!(engine.store.lease(&event.id).is_none());
    Ok(())
}

#[path = "note_repair_test.rs"]
mod repair;
