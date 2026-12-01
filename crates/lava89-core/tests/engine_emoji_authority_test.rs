#![allow(clippy::expect_used)]
#[path = "engine_emoji_own/support.rs"]
mod support;
use lava89_core::engine::{Engine, accounts::Accounts, protocol::Output, wire::Input};
use serde_json::json;
use support::*;

fn input(account: &str, retrying: bool) -> Input {
    serde_json::from_value(json!({"t":"act","req":"owned","action":if retrying {
        json!({"a":"emoji.retry","as":account,"id":"11".repeat(32)})
    } else { json!({"a":"emoji.edit","as":account,"change":change("one"),"on":true}) }}))
    .expect("wire action")
}
fn writer(account: &str) -> Accounts {
    let mut accounts = Accounts::default();
    accounts
        .add("extension", Some(account))
        .expect("saved signer");
    accounts
}
#[test]
fn worker_dispatch_policy_refuses_unsigned_readonly_removed_and_locked_writers() {
    let owner = event(1, 10030, 10, "", vec![]).pubkey;
    for retrying in [false, true] {
        let input = input(&owner, retrying);
        let mut accounts = Accounts::default();
        assert_eq!(
            Engine::authorize_emoji_action(&accounts, &input),
            Err("signed-out")
        );
        accounts
            .add(
                "key",
                Some(&lava89_protocol::encode_npub(&owner).expect("npub")),
            )
            .expect("reader");
        assert_eq!(
            Engine::authorize_emoji_action(&accounts, &input),
            Err("read-only")
        );
        accounts.add("extension", Some(&owner)).expect("writer");
        assert_eq!(Engine::authorize_emoji_action(&accounts, &input), Ok(()));
        accounts.remove(&owner).expect("remove");
        assert_eq!(
            Engine::authorize_emoji_action(&accounts, &input),
            Err("signed-out")
        );
        let key = lava89_nips::keys::SecretKey::from_bytes([1; 32]).expect("fixture key");
        let encrypted =
            lava89_nips::nip49::encrypt(&key, "fixture password", 1, 0, &[2; 16], &[3; 24])
                .expect("encrypted")
                .encode()
                .expect("encoded");
        accounts
            .import_encrypted(&encrypted, "fixture password")
            .expect("import");
        assert_eq!(Engine::authorize_emoji_action(&accounts, &input), Ok(()));
        accounts.lock(&owner).expect("lock");
        assert_eq!(
            Engine::authorize_emoji_action(&accounts, &input),
            Err("signer-missing")
        );
    }
}
#[test]
fn committed_removal_releases_pending_lookup_and_prevents_later_signing() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY]);
    let owner = event(1, 10030, 10, "", vec![]).pubkey;
    let before = writer(&owner);
    let mut after = before.clone();
    after.remove(&owner).expect("remove");
    request(&mut engine, "pending", &owner, change("one"), true, NOW);
    engine.reconcile_emoji_accounts(&before, &after, NOW + 1);
    error(engine.drain(), "cancelled");
    connected(&mut engine, NOW + 2);
    engine.tick(NOW + 30000);
    assert!(
        !engine
            .drain()
            .iter()
            .any(|out| matches!(out, Output::Sign { .. }))
    );
}
#[test]
fn signer_replacement_revokes_an_outstanding_emoji_signature() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY]);
    let old = event(1, 10030, 10, "opaque", vec![]);
    let before = writer(&old.pubkey);
    request(
        &mut engine,
        "signing",
        &old.pubkey,
        change("one"),
        true,
        NOW,
    );
    let draft = unsigned(settle(&mut engine, Some(&old), NOW + 1));
    let mut after = before.clone();
    after
        .add("extension", Some(&old.pubkey))
        .expect("replace signer");
    engine.reconcile_emoji_accounts(&before, &after, NOW + 4000);
    error(engine.drain(), "cancelled");
    finish(&mut engine, "signing", draft, NOW + 4001);
    error(engine.drain(), "unknown-sign-request");
    assert_eq!(
        engine
            .store
            .replaceable(&old.pubkey, 10030)
            .expect("original")
            .id,
        old.id
    );
}
#[test]
fn committed_removal_cancels_queued_retry_frames_and_future_sends() {
    let mut engine = Engine::new();
    configure(&mut engine, &[RELAY]);
    let old = event(1, 10030, 10, "opaque", vec![emoji("one")]);
    engine.store.insert(old.clone(), None);
    let before = writer(&old.pubkey);
    let mut after = before.clone();
    after.remove(&old.pubkey).expect("remove");
    retry(&mut engine, "retry", &old.pubkey, &old.id, NOW);
    connected(&mut engine, NOW + 1);
    engine.reconcile_emoji_accounts(&before, &after, NOW + 2);
    assert!(
        !routed(&mut engine)
            .iter()
            .any(|(_, frame)| frame[0] == "EVENT")
    );
    engine.tick(NOW + 6000);
    assert!(
        !routed(&mut engine)
            .iter()
            .any(|(_, frame)| frame[0] == "EVENT")
    );
    assert_eq!(
        engine
            .store
            .replaceable(&old.pubkey, 10030)
            .expect("readable public list")
            .id,
        old.id
    );
}
