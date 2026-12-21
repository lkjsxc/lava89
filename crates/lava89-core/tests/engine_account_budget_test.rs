//! Synthetic device records only. No external signer or relay.
#![allow(clippy::expect_used)]
use lava89_core::engine::{
    Engine,
    account_storage::{Read, load},
    accounts::Accounts,
    dm::{drafts, signers::Gate},
    wire::RelayConfig,
};
use lava89_nips::{keys::SecretKey, nip49};
use lava89_protocol::remote::Remote;
use std::collections::{BTreeMap, BTreeSet};

fn device(count: usize) -> Accounts {
    let mut accounts = Accounts::default();
    for i in 1..=count {
        accounts
            .add("extension", Some(&format!("{i:064x}")))
            .expect("add");
    }
    accounts
}
fn bunker() -> Remote {
    Remote::parse(&format!(
        "bunker://{}?relay=wss://example.test",
        "ab".repeat(32)
    ))
    .expect("session")
    .0
}
fn vault() -> (String, String) {
    let key = SecretKey::from_bytes([3; 32]).expect("fixture");
    let envelope = nip49::encrypt(&key, "fixture", 8, 1, &[4; 16], &[5; 24])
        .expect("encrypt")
        .encode()
        .expect("encode");
    (key.public_key(), envelope)
}

#[test]
fn reopen_mixed_device_and_use_every_identity() {
    let mut accounts = device(35);
    let peer = "ff".repeat(32);
    accounts.add_remote(peer.clone(), bunker()).expect("remote");
    accounts.add("create", None).expect("local");
    let (key, envelope) = vault();
    accounts
        .import_encrypted(&envelope, "fixture")
        .expect("vault");
    let raw = serde_json::to_string(&accounts).expect("save");
    let mut restored = load(Read::Text(&raw), Read::Text("7"))
        .expect("restore")
        .accounts;
    assert_eq!(restored.entries.len(), 38);
    assert_eq!(restored.active.as_ref(), Some(&key));
    assert!(restored.entries.last().expect("vault").locked());
    restored.unlock(&key, "fixture").expect("unlock");
    assert!(restored.remote(&peer).is_some());

    let mut signers = Gate::default();
    let mut routes = Engine::new();
    let mut available = BTreeMap::new();
    for entry in &restored.entries {
        let id = &entry.pubkey;
        restored.require_signer(id).expect("signer");
        drafts::saved_account(&raw, id).expect("archive");
        available.insert(id.clone(), (0, true));
        routes.configure_note_routes(
            Some(id.clone()),
            Some(vec![RelayConfig {
                url: "wss://example.test/".into(),
                read: true,
                write: true,
                search: false,
            }]),
            None,
            None,
        );
        assert_eq!(routes.sync_write_relays(id), ["wss://example.test/"]);
    }
    signers.sync(&available, &BTreeSet::new());
    for id in available.keys() {
        signers.allowed(id, 0).expect("DM signer");
        restored.use_account(id).expect("active");
    }
}

#[test]
fn full_device_replaces_in_place_and_releases_on_removal() {
    let mut accounts = device(33);
    for i in 34..=100 {
        if accounts.add("extension", Some(&format!("{i:064x}"))) == Err("too-large") {
            break;
        }
    }
    assert!(accounts.entries.len() < 100);
    let count = accounts.entries.len();
    let first = accounts.entries[0].pubkey.clone();
    accounts.add("extension", Some(&first)).expect("replace");
    assert_eq!(accounts.entries[0].authority(), 1);
    let raw = serde_json::to_string(&accounts).expect("save");
    assert!(load(Read::Text(&raw), Read::Text("9")).is_ok());
    let next = "ee".repeat(32);
    assert_eq!(
        accounts.add_remote(next.clone(), bunker()),
        Err("too-large")
    );
    let (_, envelope) = vault();
    assert_eq!(
        accounts.import_encrypted(&envelope, "fixture"),
        Err("too-large")
    );
    assert!(serde_json::to_string(&accounts).expect("unchanged") == raw);
    let mut overflow = accounts.clone();
    overflow.entries.push(device(1).entries.remove(0));
    overflow.entries.last_mut().expect("extra").pubkey = next.clone();
    let bad = serde_json::to_string(&overflow).expect("oversize");
    assert!(load(Read::Text(&bad), Read::Text("9")).is_err());
    accounts
        .add_remote(first.clone(), bunker())
        .expect("reconnect");
    let connected = accounts.entries.last().expect("remote");
    assert_eq!(connected.pubkey, first);
    assert_eq!(connected.authority(), 2);
    accounts.remove(&first).expect("remove");
    accounts.add_remote(next, bunker()).expect("reuse");
    assert_eq!(accounts.entries.len(), count);
}

#[test]
fn hints_reduce_capacity_and_oversized_replacement_is_atomic() {
    let mut accounts = device(40);
    let next = format!("{:064x}", 41);
    let mut small = accounts.clone();
    small
        .add("extension", Some(&next))
        .expect("compact identities");
    let hint = format!("wss://example.test/{}", "a".repeat(2000));
    for account in &mut accounts.entries {
        account.relay_hints = vec![hint.clone(); 8];
    }
    let saved = serde_json::to_string(&accounts).expect("save");
    assert!(load(Read::Text(&saved), Read::Text("42")).is_ok());
    assert_eq!(accounts.add("extension", Some(&next)), Err("too-large"));
    assert!(serde_json::to_string(&accounts).expect("unchanged") == saved);
    accounts
        .entries
        .push(small.entries.pop().expect("compact last"));
    let over = serde_json::to_string(&accounts).expect("save oversized");
    assert!(load(Read::Text(&over), Read::Text("42")).is_err());

    let first = small.entries[0].pubkey.clone();
    let before = serde_json::to_string(&small).expect("compact save");
    let mut remote = bunker();
    remote.relays.push("x".repeat(1024 * 1024));
    assert_eq!(small.add_remote(first, remote), Err("too-large"));
    assert_eq!(small.entries[0].authority(), 0);
    assert!(serde_json::to_string(&small).expect("preserved") == before);
}
