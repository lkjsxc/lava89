#![allow(clippy::expect_used)]
use super::*;

#[test]
fn large_follower_answer_waits_for_verification_without_replay_and_stays_bounded() {
    let mut engine = Engine::new();
    let make = |i: u64| NostrEvent {
        id: format!("{i:064x}"),
        pubkey: "a".repeat(64),
        created_at: i,
        kind: 3,
        tags: vec![vec!["p".into(), "b".repeat(64)]],
        content: "x".repeat(72 * 1024),
        sig: "0".repeat(128),
    };
    // A burst of more than 12 MiB was previously dropped and the whole
    // shared physical REQ retried. A 32 MiB queue can drain it in slices.
    for i in 0..200 {
        engine.enqueue("wss://relay.test/".into(), make(i));
    }
    assert_eq!(engine.dropped, 0);
    assert_eq!(engine.queue.len(), 200);
    assert!(engine.queue_bytes > 8 * 1024 * 1024);
    assert!(engine.queue_bytes < MAX_VERIFY_QUEUE_BYTES);

    // An unbounded or malicious relay still cannot consume arbitrary RAM.
    for i in 200..650 {
        engine.enqueue("wss://relay.test/".into(), make(i));
    }
    assert!(engine.dropped > 0);
    assert!(engine.queue_bytes <= MAX_VERIFY_QUEUE_BYTES);
    assert_accounting(&engine);
}

fn assert_accounting(engine: &Engine) {
    let mut counts = std::collections::HashMap::new();
    let mut bytes = 0;
    for queued in &engine.queue {
        *counts.entry(decode_id(&queued.event.id)).or_insert(0u16) += 1;
        bytes += queued.bytes;
    }
    assert_eq!(engine.queued_ids, counts);
    assert_eq!(engine.queue_bytes, bytes);
    assert!(bytes <= MAX_VERIFY_QUEUE_BYTES);
}

fn note() -> (NostrEvent, lava89_protocol::SecretKeyBytes) {
    let key = lava89_protocol::generate_secret_key();
    let event = lava89_protocol::finalize_event(
        &lava89_protocol::EventTemplate {
            pubkey: None,
            created_at: 100,
            kind: 1,
            tags: vec![vec!["t".into(), "topic".into()]],
            content: "pending".into(),
        },
        &key,
    )
    .expect("signed fixture");
    (event, key)
}

#[test]
fn same_id_candidates_survive_rejection_and_exact_copies_share_one_slot() {
    let (valid, key) = note();
    let mut alternate = valid.clone();
    let signer = lava89_nips::keys::SecretKey::from_bytes(*key.as_bytes()).expect("fixture");
    let digest = decode_id(&valid.id).expect("signed ID");
    alternate.sig =
        lava89_protocol::bytes_to_hex(&signer.sign(&digest, &[1; 32]).expect("alternate"));
    assert_ne!(valid.sig, alternate.sig);
    let mut bad_sig = valid.clone();
    bad_sig.sig = "0".repeat(128);
    let mut bad_body = valid.clone();
    bad_body.content.push('!');
    let mut bad_tags = valid.clone();
    bad_tags.tags[0].push("changed".into());

    let mut engine = Engine::new();
    for i in 0..31 {
        let mut filler = valid.clone();
        filler.id = format!("{i:064x}");
        engine.enqueue("test".into(), filler);
    }
    for event in [
        bad_sig,
        bad_body,
        bad_tags,
        alternate.clone(),
        valid.clone(),
    ] {
        engine.enqueue("test".into(), event);
    }
    assert_accounting(&engine);
    assert_eq!(engine.queued_ids[&Some(digest)], 5);
    engine.tick(101_000);
    assert_eq!(engine.rejected, 32);
    assert_eq!(engine.queued_ids[&Some(digest)], 4);
    for event in [&valid, &alternate] {
        engine.enqueue("test".into(), event.clone());
    }
    assert_eq!(engine.queue.len(), 4);
    assert_accounting(&engine);
    engine.tick(101_004);
    assert_eq!((engine.verified, engine.rejected), (2, 34));
    assert!(
        engine
            .store
            .lease(&valid.id)
            .is_some_and(|row| row.matches(&alternate))
    );
    assert!(engine.queue.is_empty());
    assert_accounting(&engine);
}

#[test]
fn saturated_queue_tracks_only_admitted_candidates_and_keeps_copy_charges() {
    let (valid, _) = note();
    let mut engine = Engine::new();
    for i in 0..MAX_VERIFY_QUEUE {
        let mut row = valid.clone();
        row.id = format!("{i:064x}");
        row.kind = if i == 5 { 0 } else { 1 };
        engine.enqueue("test".into(), row);
    }
    assert_eq!(engine.queue[0].event.kind, 0);
    engine.enqueue("test".into(), valid);
    assert_eq!(engine.dropped, 1);
    let event = engine.queue[20].event.clone();
    let before = engine.queue_bytes;
    for i in 0..6 {
        let relay = format!("wss://{i}.test/");
        engine.network.delivery_wire = Some((relay.clone(), "wire".into()));
        engine.enqueue(relay, event.clone());
    }
    assert_eq!(engine.queue.len(), MAX_VERIFY_QUEUE);
    assert_eq!(engine.queue[20].copies.len(), MAX_PAGE_COPIES);
    assert!(engine.queue_bytes > before);
    assert_eq!(engine.network.repeated_deliveries, 6);
    assert_accounting(&engine);
    engine.tick(101_000);
    assert!(!engine.queued_ids.contains_key(&decode_id(&event.id)));
    assert_accounting(&engine);
}
