//! A second writer can commit after capture while the original body is still on disk.
#![allow(clippy::expect_used)]
#[path = "cache_context/support.rs"]
mod support;
use lava89_core::{
    cache::{self, MetadataSnapshot, Record, context::read_contexts, durable::State},
    engine::{
        Engine,
        wire::{Output, Session},
    },
};
use lava89_protocol::{NostrEvent, VerificationResult, generate_secret_key, verify_event};
use serde_json::{Value, json};
use std::{
    future::ready,
    task::{Context, Poll, Waker},
};
use support::*;

fn checked(event: &NostrEvent) -> Record {
    assert!(matches!(verify_event(event), VerificationResult::Ok(_)));
    Record::verified(event).expect("verified fixture")
}

fn project(e: &mut Engine, sub: &str, active: &str, target: &str) -> Value {
    let mut session = Session::default();
    let open = serde_json::from_value(json!({
        "t":"open", "sub":sub, "query":{"source":"global", "account":active}
    }))
    .expect("open global");
    for cmd in session.input(open, e).expect("supported query") {
        e.input(cmd, 100_000);
    }
    e.drain()
        .into_iter()
        .flat_map(|out| session.output(out, e))
        .find_map(|out| match out {
            Output::Rows { sub: key, rows, .. } if key == sub => rows
                .into_iter()
                .find(|row| row["id"] == target)
                .map(|row| row["counts"].clone()),
            _ => None,
        })
        .expect("projected note")
}

// The native checkpoint has no pending IO. An unexpected read on the fast
// path fails the test, just like an unresolved required proof on a reload.
fn recheck(
    captured: MetadataSnapshot,
    disk: &State,
    read: std::result::Result<Vec<Record>, &'static str>,
) -> std::result::Result<MetadataSnapshot, &'static str> {
    let mut task = std::pin::pin!(captured.recheck(disk.deletion_stamp(), ready(read)));
    match task.as_mut().poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(result) => result,
        Poll::Pending => Err("unexpected wait"),
    }
}

#[test]
fn committed_owner_deletion_precedes_late_metadata_and_exact_id_replay() -> Result {
    let owner = generate_secret_key();
    let reader = generate_secret_key();
    let note = target(&generate_secret_key(), 1);
    let reaction = related(&owner, &note, 7, 2);
    let policy = event(&reader, 10000, 3, "", vec![]);
    let deletion = |key| event(key, 5, 4, "", vec![vec!["e".into(), reaction.id.clone()]]);
    let raw = [checked(&reaction), checked(&note)];
    let mut disk = State::default();
    let initial = cache::merge_metadata(None, &[checked(&policy)])?;
    disk.changed(0, false);

    // W1 captures an old journal, newest rows and resolved metadata.
    let mut resident = Engine::new();
    resident.restore_cache(&raw);
    let old = merge(None, &[capture(&resident.store, &note.id, 100)], &[])?;
    let stale = read_contexts(Some(&old))?;
    let stamp = disk.deletion_stamp();
    let captured = MetadataSnapshot {
        stamp,
        rows: cache::metadata_rows(Some(&initial))?,
    };
    resident.restore_cache(&captured.rows);
    resident.restore_contexts(stale.clone())?;
    let before = project(&mut resident, "before", &policy.pubkey, &note.id);
    assert_eq!(before["reactions"], 1);
    assert_eq!(before["context"]["current"], true);
    assert!(!resident.read_contexts.pending());

    // W2 publishes the merged checkpoint and journal together. An aborted
    // write leaves the committed stamp unchanged, as does a later ordinary write.
    let commit = cache::recover_metadata(
        Some(&initial),
        &[],
        &[checked(&deletion(&owner))],
        &Default::default(),
    )?;
    let resolved = || cache::resolve_metadata(Some(&commit.encoded), &commit.required);
    let corrected = merge(Some(&old), &[], &resolved()?)?;
    let empty = || MetadataSnapshot {
        stamp,
        rows: Vec::new(),
    };
    let mut next = disk.clone();
    next.changed(0, true);
    // This lookup has already sampled the stamp when W2 commits. It can
    // still publish the old count until the next successful observation.
    let in_flight = recheck(empty(), &disk, Err("uncommitted"))?;
    disk = next;
    let committed = disk.deletion_stamp();
    assert_ne!(committed, stamp);
    disk.changed(0, false);
    assert_eq!(disk.deletion_stamp(), committed);
    assert!(recheck(empty(), &disk, Err("missing proof")).is_err());

    // W1 has still not imported anything. Resolve authority again before
    // applying even the old committed context and replaying newest rows.
    let mut boot = Engine::new();
    let snapshot = recheck(captured, &disk, resolved())?;
    assert_eq!(snapshot.stamp, committed);
    boot.restore_cache(&snapshot.rows);
    boot.restore_contexts(stale)?;
    assert!(boot.store.lease(&reaction.id).is_none());

    // A post-commit ID lookup can find the signed original. A foreign
    // deletion must not suppress it. An idle reader has no lookup at all.
    let row = cache::validate_public_reference(&raw[0]).ok_or("public reaction")?;
    assert_eq!(row.id, reaction.id);
    let mut late = Engine::new();
    late.restore_cache(&[checked(&note), checked(&policy)]);
    late.restore_cache_references(&in_flight.rows, std::slice::from_ref(&row));
    let first = project(&mut late, "late", &policy.pubkey, &note.id);
    assert_eq!(first["reactions"], 1);
    let observed = recheck(in_flight, &disk, resolved())?;
    late.restore_cache_references(&observed.rows, &[]);

    // An overlapping reconnect can redeliver the same fully signed event
    // from multiple sources. The verified owner deletion must still win.
    late.enqueue("wss://a.invalid".into(), reaction.clone());
    late.enqueue("wss://b.invalid".into(), reaction.clone());
    assert!(late.verification_ready());
    late.tick(100_000);
    assert!(!late.verification_ready());
    assert_eq!(late.verified, 1);

    let mut foreign = Engine::new();
    foreign.restore_cache_references(&[checked(&deletion(&reader))], &raw);
    assert_eq!(foreign.store.counts(&note.id).2, 1);
    let mut exact = Engine::new();
    exact.restore_cache(&[checked(&note), checked(&policy)]);
    let update = recheck(empty(), &disk, resolved())?;
    exact.restore_cache_references(&update.rows, &[row]);
    resident.restore_cache_references(&update.rows, &[]);

    for (engine, has_context) in [
        (&mut boot, true),
        (&mut exact, false),
        (&mut resident, true),
        (&mut late, false),
    ] {
        assert!(engine.store.verified_deleted(&reaction.id));
        assert!(engine.store.lease(&reaction.id).is_none());
        assert_eq!(engine.store.counts(&note.id).2, 0);
        engine.restore_cache(&raw);
        let counts = project(engine, "replayed", &policy.pubkey, &note.id);
        assert_eq!(counts["reactions"], 0);
        if has_context {
            assert_eq!(counts["context"]["restored"], true);
            assert_eq!(counts["context"]["current"], false);
            assert!(engine.read_contexts.pending());
        } else {
            assert!(counts.get("context").is_none());
        }
        engine.restore_contexts(read_contexts(Some(&corrected))?)?;
        let counts = project(engine, "corrected", &policy.pubkey, &note.id);
        assert_eq!(counts["reactions"], 0);
        assert_eq!(counts["context"]["current"], true);
        assert_eq!(counts["context"]["lineage"], before["context"]["lineage"]);
        assert_ne!(counts["context"]["token"], before["context"]["token"]);
    }
    Ok(())
}
