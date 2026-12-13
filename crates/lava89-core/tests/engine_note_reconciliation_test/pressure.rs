use super::*;
use lava89_core::engine::protocol::Output;

fn saturated(note: &NostrEvent, raw: &str) -> Engine {
    let (mut e, _) = reader(&note.pubkey);
    saturate(&mut e, note, raw);
    e
}

fn saturate(e: &mut Engine, note: &NostrEvent, raw: &str) {
    assert!(e.network.note_outbox.restore(&note.pubkey, raw));
    let fill = engine_review_support::event(1, 1, "unrelated writes", vec![]);
    e.store.insert(fill.clone(), None);
    let lease = e.store.lease(&fill.id).expect("filler");
    for _ in 0..20_000 {
        assert!(e.pending.push_lease(lease.clone()));
    }
    assert!(!e.pending.push_lease(lease));
}

// The batch consists of pointers to one immutable ID. Committing it releases all copies.
fn release(e: &mut Engine) {
    e.pending.committed(&e.pending.batch());
}

#[test]
fn restored_sender_waits_for_cache_capacity_before_sending_once() {
    let (_, _, note, raw) = compose(&generate_secret_key());
    let mut e = saturated(&note, &raw);
    e.network.grant_note_delivery(&note.id, 2_003);
    e.tick(2_004);
    e.network.connected(RELAY, 2_005);
    e.tick(2_006);
    assert!(
        !frames(&mut e).iter().any(|f| f[0] == "EVENT"),
        "sent without a reservation"
    );
    assert!(e.network.note_outbox.pending(&note.id));
    assert_eq!(e.network.note_outbox.statuses(&[KEY.into()])[0].attempts, 1);

    release(&mut e);
    e.tick(2_100);
    let sent: Vec<_> = frames(&mut e)
        .into_iter()
        .filter(|f| f[0] == "EVENT")
        .collect();
    assert_eq!(sent, [json!(["EVENT", note])]);
    e.publication_frame_sent(RELAY, &sent[0].to_string(), true, 2_101);
    let ok = json!(["OK", note.id, true, "stored"]).to_string();
    for time in [7_000, 7_001] {
        e.network.message_observed(RELAY, &ok, time, |_| {});
    }
    e.enqueue(RELAY.into(), note.clone());
    e.tick(8_000);
    let outputs = e.drain();
    assert_eq!(
        outputs
            .iter()
            .filter(|out| matches!(out, Output::Result {
        id: Some(id), error: None, ..
    } if id == &note.id))
            .count(),
        1
    );
    assert!(matches!(e.pending.batch().as_slice(), [row] if row.matches(&note)));
    assert!(!e.network.note_outbox.pending(&note.id));
}

#[test]
fn shared_ok_retains_a_cache_write_until_capacity_returns_even_after_an_exact_echo() {
    let (_, _, note, raw) = compose(&generate_secret_key());
    let status = deliver(&note, &raw);
    for preindexed in [false, true] {
        let mut e = saturated(&note, &raw);
        if preindexed {
            e.store.insert(note.clone(), None);
        }
        e.reconcile_signed_note(status.clone());
        e.reconcile_signed_note(status.clone());
        e.tick(10_000);
        assert_eq!(e.pending.len(), 20_000);
        assert!(!e.network.note_outbox.pending(&note.id));
        assert!(e.store.lease(&note.id).is_some());
        e.enqueue(RELAY.into(), note.clone());
        e.tick(11_000);
        release(&mut e);
        e.tick(12_000);
        e.enqueue(RELAY.into(), note.clone());
        e.tick(14_000);
        assert!(
            matches!(e.pending.batch().as_slice(), [row] if row.matches(&note)),
            "missing accepted cache write"
        );
        release(&mut e);
        e.tick(30_000);
        assert!(e.pending.is_empty());
        assert!(!frames(&mut e).iter().any(|f| f[0] == "EVENT"));
    }
}

#[test]
fn verified_deletion_under_pressure_cancels_the_deferred_write_or_restored_send() {
    let key = generate_secret_key();
    let (_, _, note, raw) = compose(&key);
    let deletion = restart::deletion(&note, &key);
    for accepted in [true, false] {
        let mut e = saturated(&note, &raw);
        if accepted {
            e.reconcile_signed_note(deliver(&note, &raw));
        } else {
            e.network.grant_note_delivery(&note.id, 2_003);
        }
        e.enqueue(RELAY.into(), deletion.clone());
        e.tick(10_000);
        assert!(e.store.was_deleted(&note.id, &note.pubkey));
        release(&mut e);
        e.tick(11_000);
        e.network.connected(RELAY, 11_001);
        e.tick(12_000);
        assert!(e.store.lease(&note.id).is_none());
        assert!(matches!(e.pending.batch().as_slice(), [row] if row.matches(&deletion)));
        assert!(!frames(&mut e).iter().any(|f| f[0] == "EVENT"));
    }
}

#[path = "batch.rs"]
mod batch;

#[test]
fn deletion_in_the_slice_that_regains_capacity_suppresses_the_accepted_write() {
    let key = generate_secret_key();
    let (_, _, note, raw) = compose(&key);
    let mut e = saturated(&note, &raw);
    e.reconcile_signed_note(deliver(&note, &raw));
    let deletion = restart::deletion(&note, &key);
    e.enqueue(RELAY.into(), deletion.clone());
    release(&mut e);
    e.tick(10_000);
    assert!(e.store.was_deleted(&note.id, &note.pubkey));
    assert!(matches!(e.pending.batch().as_slice(), [row] if row.matches(&deletion)));
    assert_eq!(
        e.pending.payload_bytes(),
        e.pending.batch()[0].managed_bytes()
    );
    assert!(e.pending.public_policy_pending());
    release(&mut e);
    e.tick(11_000);
    assert!(e.pending.is_empty());
}

fn expiring_note() -> (NostrEvent, String) {
    let key = generate_secret_key();
    let (_, _, original, raw) = compose(&key);
    // Restore a signed NIP-40 note using the same checkpoint and routes.
    let note = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: original.created_at,
            kind: 1,
            tags: vec![vec!["expiration".into(), "10".into()]],
            content: original.content,
        },
        &key,
    )
    .expect("signed expiring note");
    let mut checkpoint: Value = serde_json::from_str(&raw).expect("checkpoint");
    checkpoint[0]["event"] = json!(note);
    checkpoint[0]["status"]["id"] = json!(note.id);
    (note, checkpoint.to_string())
}

#[test]
fn expiry_at_the_first_opening_suppresses_the_deferred_write() {
    let (note, raw) = expiring_note();
    let mut e = saturated(&note, &raw);
    e.reconcile_signed_note(deliver(&note, &raw));
    e.tick(9_999);
    assert!(e.store.lease(&note.id).is_some());
    release(&mut e);
    e.tick(10_000);
    assert!(e.store.verified_expired(&note.id));
    assert!(e.pending.is_empty());
    terminal::assert_sent(&e.network.note_outbox);
}

fn expire_after_eviction(echo: bool) {
    let (note, raw) = expiring_note();
    let (mut e, _) = reader(&note.pubkey);
    e.store = lava89_core::store::Store::new(1);
    saturate(&mut e, &note, &raw);
    e.reconcile_signed_note(deliver(&note, &raw));
    e.tick(9_999);
    let held = std::sync::Arc::downgrade(&e.store.lease(&note.id).expect("deferred note"));
    e.store
        .insert(engine_review_support::event(9, 1, "newer", vec![]), None);
    assert!(e.store.was_evicted(&note.id));
    assert!(held.upgrade().is_some());
    assert!(!e.store.verified_expired(&note.id));

    release(&mut e);
    if echo {
        e.enqueue(RELAY.into(), note.clone());
        assert!(e.verification_ready());
    }
    e.tick(10_000);
    // Only verification of an echo can record expiry after index eviction.
    assert_eq!(e.store.verified_expired(&note.id), echo);
    assert!(e.pending.is_empty(), "expired lease queued after eviction");
    assert_eq!(e.pending.payload_bytes(), 0);
    assert!(held.upgrade().is_none(), "outbox retained expired lease");
    terminal::assert_sent(&e.network.note_outbox);
}

#[test]
fn evicted_note_expires_when_the_opening_and_exact_echo_coincide() {
    expire_after_eviction(true);
}

#[test]
fn evicted_note_expires_without_an_echo_at_the_opening() {
    expire_after_eviction(false);
}
