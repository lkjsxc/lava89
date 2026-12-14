use super::*;
use crate::engine::protocol::Action;

fn key(n: usize) -> String {
    format!("{n:064x}")
}
/// Prepares Follow(aa) as the account; the unsigned list, or the refusal.
fn follow(e: &mut Engine) -> Result<UnsignedNostrEvent, String> {
    e.drain();
    let action = Action::Follow {
        pubkey: key(0xaa),
        value: true,
    };
    e.prepare_action("f".into(), account(), action, NOW);
    if let Some(signing) = e.signing.remove("f") {
        return Ok(signing.event);
    }
    Err(format!("{:?}", e.drain()))
}
pub(super) fn fenced(e: &mut Engine) -> bool {
    follow(e).is_err_and(|why| why.contains("follow-list-newer"))
}
/// A copy carrying a hint and petname the Store's list never had.
pub(super) fn copy(at: u64) -> NostrEvent {
    let carol = vec![
        "p".into(),
        key(3),
        "wss://hint.test/".into(),
        "carol".into(),
    ];
    sign("01", 3, at, vec![tag("p", &key(2)), carol], "")
}
fn probe_with(e: &mut Engine, copy: &NostrEvent) -> Vec<Value> {
    let mut rows = start(e);
    let wires = requests(e);
    row(e, A, &wires[A], copy);
    eose(e, A, &wires[A]);
    e.tick(NOW + 1);
    rows.extend(poll(e, NOW + 1));
    rows
}

#[test]
fn a_newer_or_tied_relay_copy_fences_kind3_edits_until_its_read_is_gone() {
    for (at, fenced_at) in [(950, true), (900, true), (800, false)] {
        let mut e = engine(&[A]);
        let base = list(900, 1);
        e.store.insert(base.clone(), None);
        let rows = probe_with(&mut e, &copy(at));
        assert_eq!(terminal(&rows)["kind"], "completeBounded", "{at}");
        assert_eq!(chunks(&rows).len(), 2, "{at}");
        assert_eq!(fenced(&mut e), fenced_at, "{at}");
        if !fenced_at {
            // An older copy cannot be lost: the edit keeps the Store list whole.
            let built = follow(&mut e).expect("older copy");
            assert_eq!(built.tags, vec![tag("p", &key(1)), tag("p", &key(0xaa))]);
        }
        assert!(e.cancel_follow_care(1, "r").is_empty());
        assert!(
            follow(&mut e).is_ok(),
            "{at}: the fence lives only as long as the read"
        );
        assert_eq!(
            e.store.replaceable(&account(), 3).map(|l| l.id.clone()),
            Some(base.id)
        );
    }
}

#[test]
fn a_verified_newer_copy_fences_before_the_probe_finishes_and_any_absent_base() {
    let mut e = engine(&[A, B]);
    e.store.insert(list(900, 1), None);
    start(&mut e);
    let wires = requests(&mut e);
    assert!(follow(&mut e).is_ok());
    row(&mut e, A, &wires[A], &copy(950));
    e.tick(NOW + 1);
    assert!(e.network.care.is_some(), "B has not answered");
    assert!(fenced(&mut e));
    assert!(e.care_overtaken(&account(), None, NOW / 1000));
    // Another account's list is not this read's concern.
    assert!(!e.care_overtaken(&key(9), None, NOW / 1000));
}

#[test]
fn a_deleted_newer_copy_does_not_fence() {
    let mut e = engine(&[A]);
    e.store.insert(list(900, 1), None);
    let newer = copy(950);
    probe_with(&mut e, &newer);
    assert!(fenced(&mut e));
    e.store
        .insert(sign("01", 5, 960, vec![tag("e", &newer.id)], ""), None);
    assert!(follow(&mut e).is_ok());
}

#[test]
fn a_newer_copy_verified_while_signing_refuses_the_signed_list() {
    let mut e = engine(&[A]);
    let base = list(900, 1);
    e.store.insert(base.clone(), None);
    let action = Action::Follow {
        pubkey: key(0xaa),
        value: true,
    };
    e.prepare_action("f".into(), account(), action, NOW);
    let unsigned = e.signing.get("f").expect("signing").event.clone();
    probe_with(&mut e, &copy(950));
    let signed = finalize_event(
        &EventTemplate {
            pubkey: Some(unsigned.pubkey.clone()),
            kind: unsigned.kind,
            content: unsigned.content.clone(),
            created_at: unsigned.created_at,
            tags: unsigned.tags.clone(),
        },
        &parse_secret_key_hex(&"01".repeat(32)).expect("fixture"),
    )
    .expect("signed");
    e.drain();
    e.accept_signature("f".into(), Some(signed), None, NOW + 2, || {
        panic!("a fenced list is never published")
    });
    let refused = e.drain().into_iter().any(|o| {
        serde_json::to_value(o).is_ok_and(|v| v.to_string().contains("follow-list-newer"))
    });
    assert!(refused);
    assert_eq!(
        e.store.replaceable(&account(), 3).map(|l| l.id.clone()),
        Some(base.id)
    );
}

#[test]
fn a_compared_base_deleted_or_expired_revokes_the_read_live_or_finished() {
    let expires = NOW / 1000 + 10;
    for cause in ["event", "coordinate", "expiry", "replaced"] {
        for finish in [false, true] {
            let mut e = engine(&[A]);
            let tags = vec![tag("p", &key(1)), tag("expiration", &expires.to_string())];
            let base = sign("01", 3, 900, tags, "");
            e.store.insert(base.clone(), None);
            let mut rows = start(&mut e);
            assert_eq!(rows[0]["update"]["cohortBase"]["id"], base.id);
            let wires = requests(&mut e);
            if finish {
                eose(&mut e, A, &wires[A]);
                rows.extend(poll(&mut e, NOW + 1));
                assert_eq!(terminal(&rows)["kind"], "completeBounded");
            }
            let at = match cause {
                "event" => vec![tag("e", &base.id)],
                "coordinate" => vec![tag("a", &format!("3:{}:", account()))],
                _ => vec![],
            };
            let now = if cause == "expiry" {
                expires * 1000
            } else if cause == "replaced" {
                // A newer Store list is what edits build on: no evidence is lost.
                e.store.insert(list(960, 4), None);
                NOW + 2
            } else {
                e.store.insert(sign("01", 5, 960, at, ""), None);
                NOW + 2
            };
            let batches = e.poll_follow_care(now);
            if cause == "replaced" {
                assert!(
                    batches
                        .iter()
                        .all(|(_, b)| !format!("{b:?}").contains("Revoked"))
                );
                continue;
            }
            assert_eq!(batches.len(), 1, "{cause} {finish}");
            let revoked = states(batches.into_iter().flat_map(|(_, b)| b).collect());
            assert_eq!(revoked.len(), 1, "{cause} {finish}");
            assert_eq!(revoked[0]["update"]["kind"], "revoked");
            assert!(e.network.care.is_none(), "{cause} {finish}");
            assert!(e.poll_follow_care(now + 1).is_empty());
        }
    }
}

#[test]
fn a_recovery_copy_does_not_change_the_cached_home_window() {
    use crate::engine::{protocol as p, time_window};
    let mut e = engine(&[A]);
    let note = sign("02", 1, 850, vec![], "followed");
    let base = sign("01", 3, 900, vec![tag("p", &note.pubkey)], "");
    e.store.insert(base, None);
    e.store.insert(note.clone(), None);
    e.open_view(
        "home".into(),
        p::Query {
            source: p::Source::Home,
            account: Some(account()),
            ..Default::default()
        },
        false,
        None,
        false,
        NOW,
    );
    let before = e.views["home"].rows.clone();
    assert_eq!(before[0].id, note.id);
    let recovery = probe_with(&mut e, &copy(950));
    assert_eq!(terminal(&recovery)["kind"], "completeBounded");
    assert!(fenced(&mut e));
    e.render("home", true);
    let view = &e.views["home"];
    assert_eq!(view.rows, before);
    assert_eq!(
        view.window.as_ref().expect("Home").events,
        time_window::events(&e.store, view, &e.private_lists)
    );
}
