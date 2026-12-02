#![allow(clippy::expect_used)]
use lava89_core::engine::{Engine, accounts::Accounts, mute_edit::Edit};
use lava89_nips::{keys::SecretKey, list_crypto};
use lava89_protocol as p;
use serde_json::json;

#[test]
fn existing_lists_round_trip_without_loss() {
    let owner = SecretKey::from_bytes(*p::generate_secret_key().as_bytes()).expect("owner");
    let mut accounts = Accounts::default();
    accounts
        .add(
            "key",
            Some(&p::encode_nsec(&p::bytes_to_hex(owner.as_bytes())).expect("nsec")),
        )
        .expect("import");
    let public = vec![
        vec!["word".into(), "public".into(), "aux".into()],
        vec!["opaque".into(), "tag".into()],
    ];
    let private = vec![
        vec!["word".into(), "private".into()],
        vec!["p".into(), "a".repeat(64)],
        vec!["t".into(), "tag".into()],
        vec!["e".into(), "b".repeat(64)],
        vec!["unknown".into(), "preserve".into()],
    ];
    let cipher = list_crypto::encrypt(&private, &owner, p::generate_secret_key().as_bytes())
        .expect("encrypt");
    let event = accounts
        .sign(&p::UnsignedNostrEvent {
            pubkey: owner.public_key(),
            created_at: 1,
            kind: 10000,
            tags: public.clone(),
            content: cipher.clone(),
        })
        .expect("sign")
        .expect("local");
    let mut engine = Engine::new();
    engine.store.insert(event.clone(), None);
    engine.private_lists.insert(
        event.id.clone(),
        accounts.private_entries(&event).expect("decrypt"),
    );
    let legacy: Edit =
        serde_json::from_value(json!({"target":{"k":"word","word":"public"},"on":true}))
            .expect("edit");
    let no_change = engine
        .mute_plan(&owner.public_key(), &[legacy], None)
        .expect("plan");
    assert!(!no_change.changed);
    assert_eq!(no_change.content, cipher);
    assert_eq!(no_change.public, public);
    assert_eq!(no_change.private, private);
    assert!(engine.drain().is_empty());
    let move_private: Edit = serde_json::from_value(
        json!({"target":{"k":"word","word":"public"},"on":true,"visibility":"private"}),
    )
    .expect("edit");
    let plan = engine
        .mute_plan(&owner.public_key(), &[move_private], None)
        .expect("plan");
    assert_eq!(plan.base, Some(event.id));
    assert!(plan.changed && plan.encrypt);
    assert_eq!(plan.public, public[1..]);
    let mut expected = private;
    expected.push(public[0].clone());
    assert_eq!(plan.private, expected);
    let encrypted =
        list_crypto::encrypt(&plan.private, &owner, p::generate_secret_key().as_bytes())
            .expect("encrypt");
    let replacement = accounts
        .sign(&p::UnsignedNostrEvent {
            pubkey: owner.public_key(),
            created_at: 2,
            kind: 10000,
            tags: plan.public,
            content: encrypted,
        })
        .expect("sign")
        .expect("local");
    assert_eq!(
        accounts.private_entries(&replacement).expect("decrypt"),
        expected
    );
    assert_eq!(replacement.tags, public[1..]);
}
