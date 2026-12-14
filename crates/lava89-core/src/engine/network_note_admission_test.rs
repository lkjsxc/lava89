//! A discard observed through draft admission outlives stale non-acceptance rows.
use super::super::tests::{KEY, RELAY, note, route};
use super::*;

fn staged(event: &NostrEvent) -> NoteOutbox {
    let mut outbox = NoteOutbox {
        enabled: true,
        ..Default::default()
    };
    outbox.stage(event, Some(KEY.into()), &[route(RELAY)], 1);
    outbox
}

fn row(outbox: &NoteOutbox) -> Result<String, &'static str> {
    Ok(outbox.snapshot().ok_or("row")?.rows[0].1.clone())
}

fn delivery(state: &str) -> Delivery {
    Delivery {
        relay: RELAY.into(),
        state: state.into(),
        message: (state == "rejected").then(|| "blocked: fixture".into()),
    }
}

fn assert_tombstone(engine: &Engine, id: &str, accepted: bool) {
    let local = &engine.network.note_outbox;
    let status = &local.entries[id].status;
    assert!(status.discarded());
    assert_eq!(status.accepted(), accepted);
    assert!(!local.pending(id));
    assert!(local.pending_body(id).is_none() && local.committed_body(id).is_none());
    assert!(local.due(u64::MAX).is_empty());
    assert!(!local.statuses(&[KEY.into()])[0].retry_ready);
    assert!(engine.store.lease(id).is_none());
    assert!(engine.missing_recent_notes().is_empty());
}

#[test]
fn admission_keeps_a_discard_across_stale_refused_and_pending_rows() -> Result<(), &'static str> {
    let event = note()?;
    let (owner, id) = (&event.pubkey, &event.id);
    let pending = staged(&event);
    let mut discarded = staged(&event);
    discarded.discard_id(id, 2);
    let mut refused = staged(&event);
    let refusal = [delivery("rejected")];
    refused.finished(id, &refusal, &refusal, false, 2);
    assert!(refused.committed_body(id).is_some());
    let mut sent = staged(&event);
    sent.accepted(id, &[delivery("accepted")], 3);
    let (pending, discarded_row, refused_row, sent) = (
        row(&pending)?,
        row(&discarded)?,
        row(&refused)?,
        row(&sent)?,
    );
    for stale in [&refused_row, &pending] {
        // The tombstone arrives as a discard row or as a refusal that observed one.
        for suppressed_refusal in [false, true] {
            let mut engine = Engine::new();
            let local = &mut engine.network.note_outbox;
            local.enabled = true;
            if suppressed_refusal {
                assert!(local.restore(owner, &refused_row));
                assert!(local.observe_discard(&discarded.entries[id].status));
                assert!(local.entries[id].status.phase == Phase::Refused);
            } else {
                assert!(local.restore(owner, &discarded_row));
            }
            assert_tombstone(&engine, id, false);
            for (raw, accepted) in [(stale, false), (&sent, true), (stale, true)] {
                let admitted = engine.admit_note_draft(owner, KEY, Some(raw))?;
                assert_eq!(admitted.as_ref(), Some(id));
                assert_tombstone(&engine, id, accepted);
            }
            assert_eq!(engine.restore_note_bodies(), 0);
            assert_tombstone(&engine, id, true);
        }
    }
    Ok(())
}
