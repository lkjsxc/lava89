#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::{RELAY, frames};
use lava89_core::engine::{
    Engine,
    protocol::{Action, Input, Output},
};
use lava89_protocol::{
    EventTemplate, NostrEvent, SecretKeyBytes, finalize_event, generate_secret_key,
    public_key_from_secret,
};
use serde_json::json;

const ORIGIN: u64 = 1_800_000_000_000;
const PAUSED: u64 = ORIGIN + 50_750;
const RESUMED: u64 = PAUSED + 21_600_000;

fn new_note(key: &SecretKeyBytes, now: u64, wall: u64) -> (Engine, NostrEvent) {
    let account = public_key_from_secret(key).expect("author");
    let mut e = Engine::new();
    e.network.note_outbox.enabled = true;
    e.network.configure(vec![RELAY.into()], now);
    e.input_with_wall_time(
        Input::Action {
            req: "send".into(),
            account,
            action: Action::Publish {
                kind: "note".into(),
                content: "after resume".into(),
                target: None,
                tags: vec![],
            },
        },
        now,
        wall,
    );
    let outputs = e.drain();
    let (unsigned, deadline) = outputs
        .iter()
        .find_map(|out| match out {
            Output::Sign {
                event, deadline, ..
            } => Some((event, *deadline)),
            _ => None,
        })
        .expect("unsigned note");
    assert_eq!(unsigned.created_at, wall / 1000);
    assert_eq!(deadline, now + 60_000);
    let note = finalize_event(
        &EventTemplate {
            pubkey: Some(unsigned.pubkey.clone()),
            kind: unsigned.kind,
            content: unsigned.content.clone(),
            created_at: unsigned.created_at,
            tags: unsigned.tags.clone(),
        },
        key,
    )
    .expect("fixture signature");
    (e, note)
}

#[test]
fn resumed_and_fresh_workers_prepare_the_same_note_at_the_same_wall_time() {
    let key = generate_secret_key();
    let (mut e, note) = new_note(&key, PAUSED, RESUMED);
    let (_, fresh) = new_note(&key, RESUMED, RESUMED);
    assert_eq!(note.created_at, 1_800_021_650);
    assert_eq!(note.id, fresh.id);
    e.accept_signature(
        "send".into(),
        Some(note.clone()),
        None,
        PAUSED + 30_000,
        || {},
    );
    assert!(e.network.note_outbox.pending(&note.id));
    let (mut e, corrected) = new_note(&key, ORIGIN + 123_250, ORIGIN + 3_250);
    assert_eq!(corrected.created_at, 1_800_000_003);
    e.accept_signature(
        "send".into(),
        Some(corrected),
        None,
        ORIGIN + 183_250,
        || {},
    );
    assert!(
        e.drain()
            .iter()
            .any(|o| matches!(o, Output::Error {code, ..} if code == "signer-timeout"))
    );
    assert!(e.network.note_outbox.snapshot().is_none());
}

#[test]
fn restoring_an_offline_note_six_hours_later_retries_the_exact_signature_and_time() {
    let (mut original, note) = new_note(&generate_secret_key(), PAUSED, PAUSED);
    original.accept_signature("send".into(), Some(note.clone()), None, PAUSED + 1, || {});
    let saved = original.network.note_outbox.snapshot().expect("checkpoint");
    let mut e = Engine::new();
    e.network.note_outbox.enabled = true;
    e.network.configure(vec![RELAY.into()], RESUMED);
    assert!(
        e.network
            .note_outbox
            .restore(&note.pubkey, &saved.rows[0].1)
    );
    e.tick(RESUMED);
    e.network.connected(RELAY, RESUMED + 1);
    e.tick(RESUMED + 2);
    assert_eq!(note.created_at, 1_800_000_050);
    let sent: Vec<_> = frames(&mut e)
        .into_iter()
        .filter(|f| f[0] == "EVENT")
        .collect();
    assert_eq!(sent, [json!(["EVENT", note])]);
    assert!(!e.drain().iter().any(|o| matches!(o, Output::Sign { .. })));
}
