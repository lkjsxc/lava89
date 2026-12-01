//! The unsolicited reply must prove the exact live pairing secret, not merely
//! decrypt or come from an arbitrary signed peer.
use lkjstr_core::engine::accounts::{Accounts, pairing::Pairing};
use lkjstr_nips::{keys::SecretKey, nip44};
use lkjstr_protocol::{
    self as p,
    remote::pairing::{LIFETIME_MS, PERMS, Pending, RELAYS},
};
use serde_json::{Value, json};
type TestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;
const AT: u64 = 1_700_000_000_000;
fn token(pending: &Pending) -> TestResult<String> {
    let uri = url::Url::parse(&pending.uri().ok_or("URI")?)?;
    uri.query_pairs()
        .find(|(k, _)| k == "secret")
        .map(|(_, v)| v.into_owned())
        .ok_or("missing secret".into())
}
fn event(pending: &Pending, value: Value, recipient: &str, at: u64) -> TestResult<p::NostrEvent> {
    let signer = SecretKey::from_bytes([7; 32])?;
    let client = lkjstr_nips::unhex::<32>(pending.client())?;
    let conversation = nip44::conversation_key(&signer, &client)?;
    let content = nip44::encrypt(&value.to_string(), &conversation, &[8; 32])?;
    Ok(p::sign_event_with_secret_hex(
        &p::UnsignedNostrEvent {
            pubkey: signer.public_key(),
            kind: 24133,
            created_at: at / 1000,
            tags: vec![vec!["p".into(), recipient.into()]],
            content,
        },
        &lkjstr_nips::hex(&[7; 32]),
    )
    .map_err(|_| "sign fixture")?)
}
fn relays() -> Vec<String> {
    RELAYS.iter().map(|r| (*r).into()).collect()
}
#[test]
fn uri_has_fresh_identity_token_and_only_requested_methods() -> TestResult {
    let a = Pending::new(AT, relays()).ok_or("new pending")?;
    let b = Pending::new(AT, relays()).ok_or("new pending")?;
    let uri = url::Url::parse(&a.uri().ok_or("URI")?)?;
    assert_eq!(uri.scheme(), "nostrconnect");
    assert_eq!(uri.host_str(), Some(a.client()));
    let pairs = uri.query_pairs().collect::<Vec<_>>();
    let urls = pairs
        .iter()
        .filter(|(k, _)| k == "relay")
        .map(|(_, v)| v.as_ref())
        .collect::<Vec<_>>();
    assert_eq!(urls, ["wss://relay.nsec.app/", "wss://nos.lol/"]);
    assert!(pairs.iter().any(|(k, v)| k == "perms" && v == PERMS));
    assert!(PERMS.split(',').any(|entry| entry == "sign_event:10030"));
    assert!(pairs.iter().any(|(k, v)| k == "name" && v == "lava89"));
    assert!(
        pairs
            .iter()
            .any(|(k, v)| k == "url" && v == "https://lava89.lkjsxc.com/")
    );
    assert!(!pairs.iter().any(|(key, _)| key == "image"));
    assert_ne!(a.client(), b.client());
    assert!(token(&a)? != token(&b)?);
    Ok(())
}
#[test]
fn response_proves_secret_and_authentication() -> TestResult {
    let a = Pending::new(AT, relays()).ok_or("pending")?;
    let secret = token(&a)?;
    let response = json!({"id":"unsolicited","result":secret});
    let valid = event(&a, response.clone(), a.client(), AT)?;
    let remote = a.accept(&valid, AT + 1).ok_or("valid reply rejected")?;
    assert_eq!(remote.peer, valid.pubkey);
    assert_eq!(remote.client().as_deref(), Some(a.client()));
    assert_eq!(remote.relays, relays());
    for value in [
        json!({"id":"unsolicited","result":"wrong"}),
        json!({"id":"unsolicited","result":"ack"}),
        json!({"result":secret}),
        json!({"id":"unsolicited","result":secret,"error":"refused"}),
    ] {
        assert!(
            a.accept(&event(&a, value, a.client(), AT)?, AT + 1)
                .is_none()
        );
    }
    let wrong = "f".repeat(64);
    assert!(
        a.accept(&event(&a, response.clone(), &wrong, AT)?, AT + 1)
            .is_none()
    );
    assert!(
        a.accept(&event(&a, response, a.client(), AT - 61_000)?, AT + 1)
            .is_none()
    );
    let mut tampered = valid.clone();
    tampered.sig = "0".repeat(128);
    assert!(a.accept(&tampered, AT + 1).is_none());
    assert!(a.accept(&valid, AT + LIFETIME_MS).is_none());
    Ok(())
}
#[test]
fn pairing_survives_account_reload_and_is_retired_atomically() -> TestResult {
    let mut accounts = Accounts::default();
    accounts.begin_pairing(AT, relays())?;
    let pending = accounts.pending_pairing().ok_or("pending")?.clone();
    let uri = pending.uri().ok_or("URI")?;
    let stored = serde_json::to_string(&accounts)?;
    let mut restored: Accounts = serde_json::from_str(&stored)?;
    restored.begin_pairing(AT + 1, relays())?;
    assert!(restored.pending_pairing().and_then(Pending::uri).as_deref() == Some(uri.as_str()));
    let reply = event(
        &pending,
        json!({"id":"pair","result":token(&pending)?}),
        pending.client(),
        AT,
    )?;
    let remote = pending.accept(&reply, AT + 1).ok_or("valid reply")?;
    let mut cancelled = restored.clone();
    cancelled.pairing = None;
    assert_eq!(
        cancelled.finish_pairing(AT + 1, reply.pubkey.clone(), remote.clone()),
        Err("cancelled")
    );
    let mut expired = restored.clone();
    expired.expire_pairing(AT + LIFETIME_MS);
    assert!(matches!(expired.pairing, Some(Pairing::Expired)));
    assert_eq!(
        expired.finish_pairing(AT + LIFETIME_MS, reply.pubkey.clone(), remote.clone()),
        Err("cancelled")
    );
    restored.accept_pairing(AT + 1, remote.clone())?;
    let saved = serde_json::to_string(&restored)?;
    let mut restored: Accounts = serde_json::from_str(&saved)?;
    assert!(restored.pending_pairing().and_then(Pending::uri).is_none());
    assert!(
        restored
            .pending_pairing()
            .and_then(Pending::connected)
            .is_some()
    );
    restored.finish_pairing(AT + 1, reply.pubkey.clone(), remote)?;
    assert!(restored.pairing.is_none());
    assert_eq!(restored.active.as_deref(), Some(reply.pubkey.as_str()));
    assert_eq!(restored.entries[0].signer, "remote");
    assert_eq!(
        restored
            .remote(&reply.pubkey)
            .and_then(|r| r.client())
            .as_deref(),
        Some(pending.client())
    );
    Ok(())
}
