#![allow(clippy::expect_used)]
use super::*;

#[test]
fn cold_reply_reads_the_address_and_exact_parent_on_separate_lanes() {
    let full = &mut Engine::new();
    let key = generate_secret_key();
    let root = article(&key, 1, "cold");
    full.store.insert(root.clone(), None);
    let target = context(&full.store, &root.id, 1).expect("article");
    let direct = signed(&key, 2, KIND, target.tags(&full.store));
    full.store.insert(direct.clone(), None);
    let target = context(&full.store, &direct.id, 2).expect("comment");
    let nested = signed(&key, 3, KIND, target.tags(&full.store));
    let e = &mut Engine::new();
    e.store.insert(nested.clone(), None);
    let q = Query {
        source: Source::Thread,
        target: Some(nested.id.clone()),
        ..Default::default()
    };
    let reads = crate::engine::thread::comment_filters(&e.store, &q);
    assert!(
        reads
            .iter()
            .any(|f| f.tags.get("A") == Some(&vec![comments::address(&root).expect("coordinate")]))
    );
    assert!(
        reads
            .iter()
            .any(|f| f.tags.get("d") == Some(&vec![String::from("cold")]))
    );
    assert!(
        reads
            .iter()
            .any(|f| f.tags.get("e") == Some(&vec![nested.id.clone()]))
    );
    assert_eq!(
        crate::engine::event_context::missing(
            &e.store,
            &[e.store.get(&nested.id).expect("focus")],
            3,
            |_| true,
            None,
        )
        .as_slice(),
        std::slice::from_ref(&direct.id)
    );
    e.store.insert(root.clone(), None);
    let ordered = crate::engine::thread::ordered(&e.store, &nested.id);
    assert_eq!(
        ordered.iter().map(|event| &event.id).collect::<Vec<_>>(),
        [&root.id, &nested.id]
    );
}

#[test]
fn conflicting_tags_wrong_root_and_wrong_authors_cannot_author_replies() {
    let owner = generate_secret_key();
    let other = generate_secret_key();
    let root = article(&owner, 1, "one");
    let unrelated = article(&other, 2, "two");
    let mut engine = Engine::new();
    engine.store.insert(root.clone(), None);
    engine.store.insert(unrelated.clone(), None);
    let base = context(&engine.store, &root.id, 3)
        .expect("root")
        .tags(&engine.store);

    let mut wrong_author = base.clone();
    wrong_author[2][1] = unrelated.pubkey.clone();
    let mut wrong_parent_author = base.clone();
    wrong_parent_author[6][1] = unrelated.pubkey.clone();
    let mut wrong_root = base.clone();
    wrong_root[0][1] = comments::address(&unrelated).expect("coordinate");
    wrong_root[2][1] = unrelated.pubkey.clone();
    let mut missing_kind = base.clone();
    missing_kind.retain(|tag| tag[0] != "k");
    let mut conflicting = base.clone();
    conflicting.push(vec!["e".into(), unrelated.id.clone()]);

    let mut wrong_version = base.clone();
    wrong_version[4][1] = unrelated.id.clone();
    for (i, tags) in [
        wrong_root,
        missing_kind,
        conflicting,
        wrong_author,
        wrong_parent_author,
        wrong_version,
    ]
    .into_iter()
    .enumerate()
    {
        let bad = signed(&other, 4 + i as u64, KIND, tags);
        engine.store.insert(bad.clone(), None);
        assert!(matches!(
            context(&engine.store, &bad.id, 9),
            Err("comment-context-invalid")
        ));
        assert!(comments::parent(&engine.store, &bad).is_none());
    }

    let original = signed(&other, 10, KIND, base);
    engine.store.insert(original.clone(), None);
    let alternate = context(&engine.store, &unrelated.id, 10).expect("unrelated");
    let mut tags = alternate.tags(&engine.store);
    tags.remove(3);
    tags[3][1] = original.id;
    tags[4][1] = KIND.to_string();
    let forged_nested = signed(&owner, 11, KIND, tags);
    engine.store.insert(forged_nested.clone(), None);
    assert!(matches!(
        context(&engine.store, &forged_nested.id, 12),
        Err("comment-context-invalid")
    ));
}

#[test]
fn checkpoint_restores_the_exact_signed_comment_for_retry() {
    let key = generate_secret_key();
    let root = article(&key, 1, "durable");
    let mut engine = Engine::new();
    engine.store.insert(root.clone(), None);
    let draft = draft(&engine, &root, &root.pubkey);
    engine.network.note_outbox.enabled = true;
    let prepared = unsigned(action(&mut engine, &root.pubkey, draft));
    let event = finalize_event(
        &EventTemplate {
            pubkey: Some(root.pubkey.clone()),
            created_at: prepared.created_at,
            kind: prepared.kind,
            tags: prepared.tags,
            content: prepared.content,
        },
        &key,
    )
    .expect("signed");
    engine.bind_note_key("test", "f357a321-11f1-4f81-8ba1-ed44295a04b3".into());
    engine.accept_signature("test".into(), Some(event.clone()), None, 100_100, || {});
    let checkpoint = engine.network.note_outbox.snapshot().expect("checkpoint");
    let mut fresh = Engine::new();
    fresh.network.note_outbox.enabled = true;
    assert!(
        fresh
            .network
            .note_outbox
            .restore(&root.pubkey, &checkpoint.rows[0].1)
    );
    let recovered = fresh.network.note_outbox.due(100_101);
    assert_eq!(recovered.len(), 1);
    assert_eq!(recovered[0], event);
}

#[test]
fn exact_article_root_is_preserved_and_expired_parent_is_refused_after_signing() {
    let key = generate_secret_key();
    let root = article(&key, 1, "exact");
    let mut engine = Engine::new();
    engine.store.insert(root.clone(), None);
    let parent = signed(
        &key,
        2,
        KIND,
        vec![
            vec!["E".into(), root.id.clone()],
            vec!["K".into(), "30023".into()],
            vec!["P".into(), root.pubkey.clone()],
            vec!["e".into(), root.id.clone()],
            vec!["k".into(), "30023".into()],
            vec!["p".into(), root.pubkey.clone()],
            vec!["expiration".into(), "101".into()],
        ],
    );
    engine.store.insert(parent.clone(), None);
    let draft = draft(&engine, &parent, &root.pubkey);
    let prepared = unsigned(action(&mut engine, &root.pubkey, draft));
    assert_eq!(prepared.tags[0][0], "E");
    assert_eq!(prepared.tags[0][1], root.id);
    let event = finalize_event(
        &EventTemplate {
            pubkey: Some(root.pubkey.clone()),
            created_at: prepared.created_at,
            kind: prepared.kind,
            tags: prepared.tags,
            content: prepared.content,
        },
        &key,
    )
    .expect("signed");
    engine.accept_signature("test".into(), Some(event), None, 101_000, || {});
    refused(engine.drain(), "target-unavailable");
}

#[test]
fn tokens_are_account_bound_and_authoring_has_a_finite_hop_budget() {
    let key = generate_secret_key();
    let root = article(&key, 1, "depth");
    let mut engine = Engine::new();
    engine.store.insert(root.clone(), None);
    let token = context(&engine.store, &root.id, 1)
        .expect("root")
        .token(&root.pubkey);
    let target = CommentTarget {
        parent_id: root.id.clone(),
        context_token: token,
    };
    let other = article(&generate_secret_key(), 1, "other").pubkey;
    assert!(matches!(
        check(&engine.store, &other, &target, 1),
        Err("comment-context-stale")
    ));

    let mut parent = root;
    for at in 2..=MAX_HOPS as u64 + 2 {
        let tags = context(&engine.store, &parent.id, at)
            .expect("bounded context")
            .tags(&engine.store);
        parent = signed(&key, at, KIND, tags);
        engine.store.insert(parent.clone(), None);
    }
    assert!(matches!(
        context(&engine.store, &parent.id, 100),
        Err("comment-context-limit")
    ));
}
