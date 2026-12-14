use super::*;
use lava89_core::engine::protocol::Output;

// An older snapshot can be written later. Neither clock nor callback order
// changes whether the relay accepted the signed event.
fn terminal(raw: &str, phase: Phase, changed: u64, sent: &Status) -> String {
    let mut entries: Value = serde_json::from_str(raw).expect("checkpoint");
    let row = &mut entries[0];
    let body = row["event"].take();
    row["changed"] = json!(changed);
    row["status"]["phase"] = json!(phase);
    if phase == Phase::Sent {
        row["status"] = json!(sent);
    } else if phase == Phase::Refused {
        row["refused_event"] = body;
        row["status"]["deliveries"] =
            json!([{"relay":RELAY, "state":"rejected","message":"blocked: fixture"}]);
    }
    entries.to_string()
}

fn receipt(raw: &str, note: &NostrEvent) -> Status {
    NoteOutbox::durable_statuses(raw)
        .expect("statuses")
        .remove(&note.id)
        .expect("receipt")
}

pub(super) fn assert_sent(outbox: &NoteOutbox) {
    let status = &outbox.statuses(&[KEY.into()])[0];
    assert!(status.phase == Phase::Sent, "lost accepted evidence");
    assert!(
        status
            .deliveries
            .iter()
            .any(|d| d.relay == RELAY && d.state == "accepted")
    );
    assert!(!status.retry_ready);
    assert!(outbox.delivery_candidates().is_empty());
}

#[test]
fn stale_terminal_cannot_overwrite_a_committed_ok_or_restore_a_refused_retry() {
    let (_, _, note, raw) = compose(&generate_secret_key());
    let accepted = deliver(&note, &raw);
    let sent = terminal(&raw, Phase::Sent, 3, &accepted);
    for phase in [Phase::Discarded, Phase::Refused] {
        for changed in [2, 4] {
            let stale = terminal(&raw, phase, changed, &accepted);
            for (first, second) in [(&sent, &stale), (&stale, &sent)] {
                let one = merge(Some(&raw), first).expect("initial");
                let two = merge(Some(&one.raw), second).expect("second");
                assert!(
                    receipt(&two.raw, &note).phase == Phase::Sent,
                    "stale terminal erased OK"
                );
                let replay = merge(Some(&two.raw), &stale).expect("repeated stale write");
                assert!(matches!(replay.settled.as_slice(), [s] if s.phase == Phase::Sent));
                let (mut restored, _) = reader(&note.pubkey);
                assert!(
                    restored
                        .network
                        .note_outbox
                        .restore(&note.pubkey, &replay.raw)
                );
                restored.retry_signed_note(&note.pubkey, KEY, 12_000);
                assert_sent(&restored.network.note_outbox);
            }
        }
    }
}

#[test]
fn delayed_ok_updates_a_terminal_observer_without_reopening_the_request() {
    for phase in [Phase::Discarded, Phase::Refused] {
        for accepted_first in [false, true] {
            for deleted in [false, true] {
                let key = generate_secret_key();
                let (mut e, _, note, raw) = compose(&key);
                let sent = deliver(&note, &raw);
                let stale = receipt(&terminal(&raw, phase, 2, &sent), &note);
                if deleted {
                    e.store.insert(
                        finalize_event(
                            &EventTemplate {
                                pubkey: None,
                                created_at: 3,
                                kind: 5,
                                tags: vec![vec!["e".into(), note.id.clone()]],
                                content: String::new(),
                            },
                            &key,
                        )
                        .expect("deletion"),
                        None,
                    );
                }
                let (first, second) = if accepted_first {
                    (sent, stale)
                } else {
                    (stale, sent)
                };
                for status in [&first, &second, &second, &first] {
                    e.reconcile_signed_note(status.clone());
                }
                e.retry_signed_note(&note.pubkey, KEY, 12_000);
                e.tick(12_000);
                assert_sent(&e.network.note_outbox);
                assert_eq!(
                    e.store.lease(&note.id).is_some(),
                    (accepted_first || phase == Phase::Refused) && !deleted
                );
                let results: Vec<_> = e
                    .drain()
                    .into_iter()
                    .filter_map(|out| match out {
                        Output::Result { req, error, .. } if req == "post" => Some(error.is_none()),
                        _ => None,
                    })
                    .collect();
                assert_eq!(results, [accepted_first]);
                for now in [13_000, 14_000] {
                    e.enqueue(RELAY.into(), note.clone());
                    e.tick(now);
                }
                assert_eq!(e.store.lease(&note.id).is_some(), !deleted);
                assert!(!frames(&mut e).iter().any(|f| f[0] == "EVENT"));
            }
        }
    }
}

#[test]
fn a_signed_local_delete_cancels_sends_and_an_overlapping_ok_cannot_revive_the_row() {
    use lava89_core::engine::protocol::{Action, Input};
    let key = generate_secret_key();
    let (mut e, _, note, raw) = compose(&key);
    let accepted = deliver(&note, &raw);
    e.input(
        Input::Action {
            req: "delete".into(),
            account: note.pubkey.clone(),
            action: Action::Publish {
                kind: "delete".into(),
                content: String::new(),
                target: Some(note.id.clone()),
                tags: vec![],
            },
        },
        3_000,
    );
    let unsigned = e
        .drain()
        .into_iter()
        .find_map(|out| match out {
            Output::Sign { event, .. } => Some(event),
            _ => None,
        })
        .expect("delete template");
    assert_eq!(unsigned.kind, 5);
    let deletion = finalize_event(
        &EventTemplate {
            pubkey: Some(unsigned.pubkey),
            created_at: unsigned.created_at,
            kind: unsigned.kind,
            tags: unsigned.tags,
            content: unsigned.content,
        },
        &key,
    )
    .expect("delete signature");
    e.accept_signature("delete".into(), Some(deletion), None, 3_001, || {});
    assert!(e.store.was_deleted(&note.id, &note.pubkey));
    e.reconcile_signed_note(accepted);
    e.tick(10_000);
    e.network.connected(RELAY, 10_001);
    e.tick(11_000);
    assert!(e.store.lease(&note.id).is_none());
    assert!(!e.network.note_outbox.pending(&note.id));
    assert!(!e.pending.batch().iter().any(|row| row.matches(&note)));
    assert!(
        !frames(&mut e)
            .iter()
            .any(|f| f[0] == "EVENT" && f[1]["id"] == note.id)
    );
    assert!(
        !e.drain()
            .iter()
            .any(|out| matches!(out, Output::Result {req, error: None, ..} if req == "post"))
    );
}
