use super::*;
use lava89_core::cache::{Record, Restored};

pub(super) fn deletion(note: &NostrEvent, key: &SecretKeyBytes) -> NostrEvent {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: note.created_at + 1,
            kind: 5,
            tags: vec![vec!["e".into(), note.id.clone()]],
            content: String::new(),
        },
        key,
    )
    .expect("signed deletion")
}

#[test]
fn restart_after_peer_sent_before_either_ordinary_cache_commit() {
    let key = generate_secret_key();
    let (_, _, note, raw) = compose(&key);
    let mut peer = accepted_delivery(&note, &raw);
    let checkpoint = peer.network.note_outbox.snapshot().expect("first OK");
    let accepted = |e: &Engine| {
        e.network
            .note_outbox
            .acceptance_records(&e.store)
            .expect("cache rows")
    };
    // An aborted write and an earlier in-flight revision must leave the same
    // verified body available without another send or a durable retry body.
    peer.fail_note_checkpoint(checkpoint.revision);
    peer.network.note_outbox.committed(checkpoint.revision - 1);
    let events = accepted(&peer);
    assert_eq!(events.len(), 1);
    assert!(
        matches!(events[0].restore(), Ok(Restored::Verified(event)) if json!(event) == json!(note))
    );
    let saved = peer.network.note_outbox.snapshot().expect("retry commit");
    let committed = merge(Some(&raw), &saved.rows[0].1).expect("shared checkpoint");
    assert!(!committed.raw.contains(&note.content));
    peer.network.commit_note_checkpoint(saved.revision, 9_501);
    assert!(accepted(&peer).is_empty());
    drop(peer);

    // Only the two parts of the Sent transaction survive this cut.
    let deleted = Record::verified(&deletion(&note, &key)).expect("signed deletion");
    for hidden in [false, true] {
        let (mut e, mut s) = reader(&note.pubkey);
        if hidden {
            e.restore_cache(std::slice::from_ref(&deleted));
        }
        e.restore_cache(&events);
        assert!(e.network.note_outbox.restore(&note.pubkey, &committed.raw));
        e.retry_signed_note(&note.pubkey, KEY, 10_000);
        e.network.connected(RELAY, 10_001);
        e.tick(30_000);
        terminal::assert_sent(&e.network.note_outbox);
        let updates = output(&mut s, &mut e);
        let home = rows(&updates, "home", &note.id);
        assert_eq!(home.len(), usize::from(!hidden));
        assert!(home.iter().all(|row| row["pending"].is_null()));
        assert_eq!(e.store.lease(&note.id).is_some(), !hidden);
        assert!(!frames(&mut e).iter().any(|f| f[0] == "EVENT"));
    }
}

#[test]
fn a_deletion_before_the_positive_checkpoint_suppresses_the_body() {
    let key = generate_secret_key();
    let (_, _, note, raw) = compose(&key);
    let mut peer = accepted_delivery(&note, &raw);
    peer.store.insert(deletion(&note, &key), None);
    assert!(peer.store.was_deleted(&note.id, &note.pubkey));
    let queue = &peer.network.note_outbox;
    terminal::assert_sent(queue);
    assert!(
        queue
            .acceptance_records(&peer.store)
            .expect("cache rows")
            .is_empty()
    );
}
