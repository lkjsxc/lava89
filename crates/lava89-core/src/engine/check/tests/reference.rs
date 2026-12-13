use super::*;
use crate::engine::{
    action_window::{
        Request,
        edit::{Change, Edit},
    },
    mute_edit,
    wire::actions::MuteTarget,
};
use lava89_protocol::{
    EventPointer, ProfilePointer, encode_nevent, encode_note, encode_nprofile, encode_npub,
    encode_nsec,
};

#[test]
fn only_public_unambiguous_references_decode_without_effects() {
    let mut engine = Engine::new();
    let id = "cd".repeat(32);
    let pointer = |kind| {
        encode_nevent(&EventPointer {
            id: id.clone(),
            relays: Some(vec!["wss://hint.test".into()]),
            author: Some(key(2)),
            kind: Some(kind),
        })
        .unwrap()
    };
    let profile = encode_nprofile(&ProfilePointer {
        pubkey: key(2),
        relays: None,
    })
    .unwrap();
    for (value, k) in [
        (encode_note(&id).unwrap(), "event"),
        (pointer(1), "event"),
        (encode_npub(&key(2)).unwrap(), "key"),
        (profile, "key"),
    ] {
        let out = local(
            &engine,
            1,
            json!({"k":"reference","value":format!("nostr:{value}")}),
            "resolve-https",
        );
        assert_eq!(out["reference"]["k"], k);
        assert_eq!(out["evidence"]["observations"], json!([]));
    }
    assert_eq!(
        cached(&engine, article())["reference"],
        json!({"k":"coordinate","kind":30023,"pubkey":key(2),"identifier":"a:b"})
    );
    for (value, reason) in [
        (id.clone(), "ambiguous"),
        ("a@b.test".into(), "ambiguous"),
        (encode_nsec(&"11".repeat(32)).unwrap(), "invalid"),
        ("note1bad".into(), "invalid"),
        ("a".repeat(2049), "too-large"),
        (pointer(1059), "unsupported"),
    ] {
        let out = local(
            &engine,
            1,
            json!({"k":"reference","value":value}),
            "resolve-https",
        );
        assert_eq!(out, json!({"k":"rejected","reason":{"k":reason}}));
    }
    assert_eq!(
        cached(&engine, json!({"k":"pubkey","pubkey":"ff".repeat(32)}))["reason"]["k"],
        "invalid"
    );
    assert!(engine.network.drain_effects().is_empty());
}

#[test]
fn retained_evidence_is_per_version_positive_bounded_and_unique() {
    let mut engine = Engine::new();
    let note = event(2, 1, 1, vec![], "note");
    let target = json!({"k":"eventId","id":note.id});
    let evidence = |engine: &Engine| cached(engine, target.clone())["evidence"].clone();
    assert_eq!(evidence(&engine)["availability"], "not-retained");
    engine.store.insert(note.clone(), None);
    assert_eq!(evidence(&engine)["availability"], "held");
    assert_eq!(evidence(&engine)["observations"], json!([]));
    for i in 0..9 {
        let relay = format!("wss://relay{i}.test");
        for _ in 0..2 {
            engine.store.note_seen(&note.id, &relay);
        }
    }
    assert_eq!(
        evidence(&engine)["observations"].as_array().unwrap().len(),
        6
    );
    assert_eq!(evidence(&engine)["coverage"], "retained-positive-only");
    let conflict = encode_nevent(&EventPointer {
        id: note.id.clone(),
        author: Some(key(3)),
        kind: None,
        relays: None,
    })
    .unwrap();
    assert_eq!(
        cached(&engine, json!({"k":"reference","value":conflict}))["reason"]["k"],
        "invalid"
    );
    for at in [2, 3] {
        let post = event(2, 30023, at, vec![tag("d", "a:b")], "article");
        engine
            .store
            .insert(post.clone(), Some("wss://user:pass@relay.test"));
        for url in [
            "wss://a.test",
            "wss://a.test/",
            "ws://b.test/?key=bad",
            "https://no.test",
        ] {
            engine.store.note_seen(&post.id, url);
        }
        let current = cached(&engine, article());
        assert_eq!(current["evidence"]["event"]["id"], post.id);
        assert_eq!(
            current["evidence"]["observations"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let p = event(2, 0, at, vec![], "{}");
        engine.store.insert(p.clone(), Some("wss://a.test"));
        assert_eq!(
            cached(&engine, json!({"k":"pubkey","pubkey":key(2)}))["evidence"]["event"]["id"],
            p.id
        );
    }
    engine.store = crate::store::Store::new(1);
    engine.store.insert(note, Some("wss://old.test"));
    engine.store.insert(event(2, 1, 5, vec![], "other"), None);
    assert_eq!(evidence(&engine)["availability"], "not-retained");
    assert_eq!(evidence(&engine)["observations"], json!([]));
    assert!(engine.network.drain_effects().is_empty());
}

#[test]
fn effective_reader_policy_redacts_public_private_pending_deleted_and_expired() {
    let mut engine = Engine::new();
    let note = event(
        2,
        1,
        1,
        vec![tag("t", "Lava"), tag("e", &"de".repeat(32))],
        "a Word",
    );
    let target = json!({"k":"eventId","id":note.id});
    engine.store.insert(note.clone(), Some("wss://a.test"));
    let restricted = json!({"k":"restricted"});
    for (index, mute) in [
        tag("p", &key(2)),
        tag("e", &note.id),
        tag("e", &"de".repeat(32)),
        tag("t", "lava"),
        tag("word", "word"),
    ]
    .into_iter()
    .enumerate()
    {
        let list = event(1, 10000, index as u64 + 1, vec![mute], "");
        engine.store.insert(list, None);
        assert_eq!(cached(&engine, target.clone()), restricted);
    }
    let list = event(1, 10000, 9, vec![], "opaque");
    engine.store.insert(list.clone(), None);
    engine
        .private_lists
        .insert(list.id.clone(), vec![tag("p", &key(2))]);
    assert_eq!(cached(&engine, target.clone()), restricted);
    assert_eq!(cached(&engine, article()), restricted);
    assert_eq!(
        local(&engine, 3, target.clone(), "cache-only")["evidence"]["availability"],
        "held"
    );
    engine.private_lists.remove(&list.id);
    let req = Request {
        client: 1,
        req: "edit".into(),
    };
    engine.preview_action_window(
        req.clone(),
        Some(Edit {
            account: key(1),
            change: Change::Mute(mute_edit::Edit {
                target: MuteTarget::Person { pubkey: key(2) },
                on: true,
                visibility: None,
            }),
        }),
    );
    assert_eq!(cached(&engine, target.clone()), restricted);
    engine.preview_action_window(req, None);
    let private = event(2, 23194, 4, vec![], "opaque");
    engine.store.insert(private.clone(), Some("wss://a.test"));
    assert_eq!(
        cached(&engine, json!({"k":"eventId","id":private.id})),
        restricted
    );
    engine
        .store
        .insert(event(2, 5, 8, vec![tag("e", &note.id)], ""), None);
    let expired = event(2, 1, 7, vec![tag("expiration", "100")], "old");
    engine.store.insert(expired.clone(), Some("wss://a.test"));
    for id in [note.id, expired.id] {
        let out = cached(&engine, json!({"k":"eventId","id":id}));
        assert_eq!(out["evidence"]["availability"], "deleted-or-expired");
        assert!(out["evidence"]["event"].is_null());
        assert_eq!(out["evidence"]["observations"], json!([]));
    }
}
