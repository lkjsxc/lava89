#![allow(clippy::expect_used)]
mod engine_review_support;

use engine_review_support::{RELAY, accept, frames, output};
use lava89_core::engine::{
    Engine,
    network::{
        Effect,
        note_outbox::{NoteOutbox, Phase, Status, merge},
    },
    wire::Session,
};
use lava89_protocol::{
    EventTemplate, NostrEvent, SecretKeyBytes, UnsignedNostrEvent, finalize_event,
    generate_secret_key, public_key_from_secret,
};
use serde_json::{Value, json};

const OTHER: &str = "wss://other.test/";
const KEY: &str = "f357a321-11f1-4f81-8ba1-ed44295a04b3";

fn reader(author: &str) -> (Engine, Session) {
    let mut e = Engine::new();
    e.network.note_outbox.enabled = true;
    e.network.note_outbox.require_delivery_owner();
    e.network.configure(vec![RELAY.into(), OTHER.into()], 2_000);
    let mut s = Session::default();
    for (sub, query) in [
        ("home", json!({"source":"home","account":author})),
        (
            "profile",
            json!({"source":"profile","account":author,"pubkey":author}),
        ),
        ("other", json!({"source":"home","account":"ab".repeat(32)})),
    ] {
        accept(
            &mut s,
            &mut e,
            json!({"t":"open","sub":sub,"query":query}),
            2_000,
        );
    }
    output(&mut s, &mut e);
    (e, s)
}

fn rows<'a>(messages: &'a [Value], sub: &str, id: &str) -> Vec<&'a Value> {
    messages
        .iter()
        .filter(|m| m["sub"] == sub)
        .flat_map(|m| {
            m["rows"].as_array().into_iter().flatten().chain(
                m["ops"].as_array().into_iter().flatten().flat_map(|op| {
                    op["rows"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .chain(op.get("row"))
                }),
            )
        })
        .filter(|row| row["id"] == id)
        .collect()
}

// The publishing graph signed and checkpointed the note, but has not won the delivery lock.
fn compose(key: &SecretKeyBytes) -> (Engine, Session, NostrEvent, String) {
    compose_draft(key, json!({"text":"One note across Workers"}))
}

fn compose_draft(key: &SecretKeyBytes, draft: Value) -> (Engine, Session, NostrEvent, String) {
    let author = public_key_from_secret(key).expect("author");
    let (mut e, mut s) = reader(&author);
    accept(
        &mut s,
        &mut e,
        json!({"t":"act","req":"post","action":{"a":"publish","as":author,
        "what":{"k":"note","noteKey":KEY,"draft":draft}}}),
        2_000,
    );
    e.bind_note_key("post", KEY.into());
    let sign = output(&mut s, &mut e);
    let unsigned: UnsignedNostrEvent =
        serde_json::from_str(sign[0]["event"].as_str().expect("sign request")).expect("template");
    let note = finalize_event(
        &EventTemplate {
            pubkey: Some(author),
            created_at: unsigned.created_at,
            kind: unsigned.kind,
            tags: unsigned.tags,
            content: unsigned.content,
        },
        key,
    )
    .expect("signed note");
    e.accept_signature("post".into(), Some(note.clone()), None, 2_001, || {});
    let signed = output(&mut s, &mut e);
    assert_eq!(rows(&signed, "home", &note.id)[0]["noteKey"], KEY);
    assert_eq!(rows(&signed, "profile", &note.id)[0]["pending"], true);
    let checkpoint = e.network.note_outbox.snapshot().expect("pending note");
    e.network.commit_note_checkpoint(checkpoint.revision, 2_002);
    (e, s, note, checkpoint.rows[0].1.clone())
}

// Another Worker wins delivery. One relay refuses, the other reconnects and accepts slowly.
fn accepted_delivery(note: &NostrEvent, raw: &str) -> Engine {
    let (mut e, _) = reader(&note.pubkey);
    assert!(e.network.note_outbox.restore(&note.pubkey, raw));
    e.network.grant_note_delivery(&note.id, 2_003);
    e.tick(2_004);
    e.network.connected(OTHER, 2_005);
    e.network.disconnected(RELAY, 2_006);
    e.tick(3_506);
    e.network.connected(RELAY, 3_507);
    let mut sent = vec![];
    for effect in e.network.drain_effects() {
        if let Effect::Send(relay, frame) = effect
            && frame.starts_with("[\"EVENT\"")
        {
            assert_eq!(
                serde_json::from_str::<Value>(&frame).expect("EVENT"),
                json!(["EVENT", note])
            );
            e.publication_frame_sent(&relay, &frame, true, 3_508);
            sent.push(relay);
        }
    }
    sent.sort();
    assert_eq!(sent, [RELAY, OTHER]);
    for (relay, ok, message, at) in [
        (OTHER, false, "blocked: local policy", 3_510),
        (RELAY, true, "stored", 9_500),
    ] {
        assert!(e.network.note_outbox.pending(&note.id));
        let frame = json!(["OK", note.id, ok, message]).to_string();
        e.network.message_observed(relay, &frame, at, |_| {});
    }
    e
}

fn deliver(note: &NostrEvent, raw: &str) -> Status {
    let e = accepted_delivery(note, raw);
    let saved = e.network.note_outbox.snapshot().expect("settlement");
    let committed = merge(Some(raw), &saved.rows[0].1).expect("commit");
    let status = NoteOutbox::durable_statuses(&committed.raw)
        .expect("receipts")
        .remove(&note.id)
        .expect("note receipt");
    assert!(status.phase == Phase::Sent);
    let answers = &status.deliveries;
    for (url, state) in [(OTHER, "rejected"), (RELAY, "accepted")] {
        assert!(answers.iter().any(|d| d.relay == url && d.state == state));
    }
    status
}

#[test]
fn another_workers_ok_confirms_the_optimistic_row() {
    confirm(false);
}

#[test]
fn another_workers_ok_confirms_a_row_even_when_a_relay_copy_arrives_first() {
    confirm(true);
}

fn confirm(echo: bool) {
    let (mut e, mut s, note, raw) = compose(&generate_secret_key());
    let status = deliver(&note, &raw);
    if echo {
        e.enqueue(RELAY.into(), note.clone());
    }
    e.reconcile_signed_note(status.clone());
    e.reconcile_signed_note(status);
    e.tick(10_000);
    let settled = output(&mut s, &mut e);
    assert!(
        e.store.get(&note.id).is_some(),
        "lost the signed note, echo={echo}"
    );
    let results: Vec<_> = settled
        .iter()
        .filter(|m| m["t"] == "result" && m["req"] == "post")
        .collect();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0]["ok"], true);
    assert!(matches!(e.pending.batch().as_slice(), [row] if row.matches(&note)));
    for sub in ["home", "profile"] {
        let updates = rows(&settled, sub, &note.id);
        assert!(!updates.is_empty(), "missing {sub} confirmation");
        assert!(
            updates
                .iter()
                .all(|r| r["pending"].is_null() && r["noteKey"].is_null())
        );
    }
    assert!(rows(&settled, "other", &note.id).is_empty());
    e.enqueue(RELAY.into(), note.clone());
    e.tick(30_000);
    assert_eq!(e.store.len(), 1);
    assert_eq!(e.pending.batch().len(), 1);
    assert!(!frames(&mut e).iter().any(|f| f[0] == "EVENT"));
}

#[test]
fn another_workers_ok_reaches_home_even_if_the_event_cache_lagged_at_boot() {
    let (_, _, note, raw) = compose(&generate_secret_key());
    let (mut e, mut s) = reader(&note.pubkey);
    assert!(e.network.note_outbox.restore(&note.pubkey, &raw));
    e.reconcile_signed_note(deliver(&note, &raw));
    e.tick(10_000);
    let messages = output(&mut s, &mut e);
    assert_eq!(rows(&messages, "home", &note.id).len(), 1);
    assert_eq!(rows(&messages, "profile", &note.id).len(), 1);
    assert!(matches!(e.pending.batch().as_slice(), [row] if row.matches(&note)));
    assert!(rows(&messages, "other", &note.id).is_empty());
    assert!(!frames(&mut e).iter().any(|f| f[0] == "EVENT"));
}

#[test]
fn another_workers_discard_still_removes_an_unseen_tentative_note() {
    let (mut e, _, note, raw) = compose(&generate_secret_key());
    let mut peer = NoteOutbox::default();
    assert!(peer.restore(&note.pubkey, &raw));
    let id = peer.discard(&note.pubkey, KEY, 3_000);
    assert_eq!(id, Some(note.id.clone()));
    let saved = peer.snapshot().expect("discard");
    peer.committed(saved.revision);
    e.reconcile_signed_note(peer.statuses(&[KEY.into()])[0].clone());
    assert!(e.store.get(&note.id).is_none());
    assert!(e.pending.batch().is_empty());
}

#[test]
fn a_shared_ok_cannot_restore_a_deleted_note() {
    let key = generate_secret_key();
    let (mut e, _, note, raw) = compose(&key);
    let deletion = restart::deletion(&note, &key);
    e.store.insert(deletion, None);
    e.reconcile_signed_note(deliver(&note, &raw));
    assert!(e.store.lease(&note.id).is_none());
    assert!(e.pending.batch().is_empty());
}

#[path = "engine_note_reconciliation_test/pressure.rs"]
mod pressure;
#[path = "engine_note_reconciliation_test/restart.rs"]
mod restart;
#[path = "engine_note_reconciliation_test/terminal.rs"]
mod terminal;
