#![allow(clippy::expect_used, clippy::panic)]
use super::*;
use crate::engine::{
    Engine,
    protocol::{Action, Input, Output, Query, Source},
};
use lava89_protocol::{
    EventTemplate, NostrEvent, SecretKeyBytes, UnsignedNostrEvent, finalize_event,
    generate_secret_key,
};

const RELAY: &str = "ws://127.0.0.1:19082/";

fn signed(key: &SecretKeyBytes, at: u64, kind: u64, tags: Vec<NostrTag>) -> NostrEvent {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: at,
            kind,
            content: "fixture".into(),
            tags,
        },
        key,
    )
    .expect("signed event")
}

fn article(key: &SecretKeyBytes, at: u64, slug: &str) -> NostrEvent {
    signed(key, at, 30023, vec![vec!["d".into(), slug.into()]])
}

fn action(engine: &mut Engine, account: &str, action: Action) -> Vec<Output> {
    engine.input(
        Input::Action {
            req: "test".into(),
            account: account.into(),
            action,
        },
        100_000,
    );
    engine.drain()
}

fn draft(engine: &Engine, parent: &NostrEvent, account: &str) -> Action {
    let token = context(&engine.store, &parent.id, 100)
        .expect("ready")
        .token(account);
    Action::Comment {
        target: CommentTarget {
            parent_id: parent.id.clone(),
            context_token: token,
        },
        content: "synthetic comment".into(),
        tags: vec![],
    }
}

fn unsigned(outputs: Vec<Output>) -> UnsignedNostrEvent {
    outputs
        .into_iter()
        .find_map(|out| match out {
            Output::Sign { event, .. } => Some(event),
            _ => None,
        })
        .expect("sign request")
}

fn refused(outputs: Vec<Output>, code: &str) {
    assert!(
        outputs
            .into_iter()
            .any(|out| matches!(out, Output::Error { code: err, .. } if err == code))
    );
}

#[test]
fn direct_tags_and_nested_tags_survive_article_replacement_and_parent_deletion() {
    let mut e = Engine::new();
    let owner = generate_secret_key();
    let visitor = generate_secret_key();
    let v1 = article(&owner, 1, "story");
    let v2 = article(&owner, 2, "story");
    let visitor_pk = signed(&visitor, 1, 1, vec![]).pubkey;
    let coordinate = comments::address(&v1).expect("coordinate");
    e.store.insert(v1.clone(), Some(RELAY));
    let publish = draft(&e, &v1, &visitor_pk);
    let direct = unsigned(action(&mut e, &visitor_pk, publish));
    let tags = |names: &[&[&str]]| {
        names
            .iter()
            .map(|parts| parts.iter().map(|part| (*part).to_owned()).collect())
            .collect::<Vec<NostrTag>>()
    };
    assert_eq!(direct.kind, KIND);
    assert_eq!(
        &direct.tags[..7],
        tags(&[
            &["A", &coordinate, RELAY],
            &["K", "30023"],
            &["P", &v1.pubkey],
            &["a", &coordinate, RELAY],
            &["e", &v1.id, RELAY, &v1.pubkey],
            &["k", "30023"],
            &["p", &v1.pubkey],
        ])
    );
    let direct = signed(&visitor, 100, KIND, direct.tags);
    e.store.insert(direct.clone(), Some(RELAY));
    e.store.insert(v2.clone(), Some(RELAY));
    assert!(e.store.get(&v1.id).is_none());
    assert_eq!(comments::parent(&e.store, &direct), Some(v2.id.clone()));

    let reply = draft(&e, &direct, &v1.pubkey);
    // Finish the outstanding direct signing request before requesting another.
    e.refuse_sign("test".into(), "cancelled");
    let nested = unsigned(action(&mut e, &v1.pubkey, reply));
    assert_eq!(
        &nested.tags[..6],
        tags(&[
            &["A", &coordinate, RELAY],
            &["K", "30023"],
            &["P", &v1.pubkey],
            &["e", &direct.id, RELAY, &visitor_pk],
            &["k", "1111"],
            &["p", &visitor_pk],
        ])
    );
    let nested = signed(&owner, 101, KIND, nested.tags);
    e.store.insert(nested.clone(), None);
    let request = draft(&e, &nested, &visitor_pk);
    let forged = signed(&owner, 102, 5, tags(&[&["e", &direct.id]]));
    e.store.insert(forged, None);
    assert!(e.store.get(&direct.id).is_some());
    e.store
        .insert(signed(&visitor, 103, 5, tags(&[&["e", &direct.id]])), None);
    assert!(e.store.verified_deleted(&direct.id));
    assert_eq!(comments::parent(&e.store, &nested), Some(direct.id.clone()));
    let ordered = super::super::thread::ordered(&e.store, &v2.id);
    assert_eq!(
        ordered.iter().map(|event| &event.id).collect::<Vec<_>>(),
        [&v2.id, &nested.id]
    );
    e.refuse_sign("test".into(), "cancelled");
    refused(action(&mut e, &visitor_pk, request), "target-unavailable");

    let mute = signed(&visitor, 104, 10000, tags(&[&["e", &v1.id]]));
    e.store.insert(mute, None);
    let q = Query {
        source: Source::Thread,
        account: Some(visitor_pk),
        ..Default::default()
    };
    assert_eq!(
        crate::engine::query::hidden(&e.store, &q, &nested).as_deref(),
        Some("muted-thread")
    );
}

#[test]
fn refuses_stale_signer_and_legacy_or_applet_bypasses() {
    let mut e = Engine::new();
    let key = generate_secret_key();
    let v1 = article(&key, 1, "same");
    let v2 = article(&key, 2, "same");
    e.store.insert(v1.clone(), None);
    let draft = draft(&e, &v1, &v1.pubkey);
    let sign = unsigned(action(&mut e, &v1.pubkey, draft));
    e.store.insert(v2.clone(), None);
    let event = finalize_event(
        &EventTemplate {
            pubkey: Some(v1.pubkey.clone()),
            created_at: sign.created_at,
            kind: sign.kind,
            content: sign.content,
            tags: sign.tags,
        },
        &key,
    )
    .expect("signed");
    e.accept_signature("test".into(), Some(event), None, 100_100, || {
        panic!("stale signer was accepted")
    });
    refused(e.drain(), "comment-context-stale");

    for (kind, error) in [
        ("reply", "comment-context-required"),
        ("applet:1111", "unsupported-publication"),
    ] {
        refused(
            action(
                &mut e,
                &v1.pubkey,
                Action::Publish {
                    kind: kind.into(),
                    content: "fixture".into(),
                    target: Some(v2.id.clone()),
                    tags: vec![],
                },
            ),
            error,
        );
    }
    let channel = signed(&key, 1, 40, vec![]);
    let message = signed(
        &key,
        2,
        42,
        vec![vec![
            "e".into(),
            channel.id.clone(),
            "".into(),
            "root".into(),
        ]],
    );
    let note = signed(&key, 1, 1, vec![]);
    e.store.insert(channel, None);
    for target in [note, message] {
        e.store.insert(target.clone(), None);
        let event = unsigned(action(
            &mut e,
            &target.pubkey,
            Action::Publish {
                kind: "reply".into(),
                content: "legacy".into(),
                target: Some(target.id.clone()),
                tags: vec![],
            },
        ));
        assert_eq!(event.kind, target.kind);
        assert!(
            event
                .tags
                .iter()
                .any(|tag| tag[0] == "e" && tag[1] == target.id)
        );
        e.refuse_sign("test".into(), "cancelled");
    }
}

#[path = "comment_evidence_test.rs"]
mod evidence;
