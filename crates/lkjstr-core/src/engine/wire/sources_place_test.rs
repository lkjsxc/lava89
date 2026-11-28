#![allow(clippy::expect_used)]

use crate::engine::wire::{Query, Session, timeline_projected};
use crate::engine::{Engine, protocol as p};
use lkjstr_protocol::{EventTemplate, NostrEvent, finalize_event, generate_secret_key};

fn signed(
    key: &lkjstr_protocol::SecretKeyBytes,
    created_at: u64,
    kind: u64,
    tags: Vec<Vec<String>>,
) -> NostrEvent {
    let template = EventTemplate {
        pubkey: None,
        created_at,
        kind,
        content: "note".into(),
        tags,
    };
    finalize_event(&template, key).expect("fixture")
}

/// A history bound newer than a reposted note must not drop or move the row its repost placed.
#[test]
fn a_bounded_list_keeps_an_old_reposted_note_at_its_repost() {
    let (author, other, elder) = (
        generate_secret_key(),
        generate_secret_key(),
        generate_secret_key(),
    );
    // The original is by someone the reader does not follow, as in the owner's feeds.
    let old = signed(&elder, 1_500_000_000, 1, vec![]);
    let newest = signed(&author, 1_700_000_000, 1, vec![]);
    let repost = signed(
        &author,
        1_699_500_000,
        6,
        vec![vec!["e".into(), old.id.clone()]],
    );
    let last = signed(&author, 1_699_000_000, 1, vec![]);
    let follows = signed(
        &other,
        1_760_000_000,
        3,
        vec![vec!["p".into(), newest.pubkey.clone()]],
    );
    let mut engine = Engine::new();
    for event in [&old, &newest, &repost, &last, &follows] {
        engine.store.insert(event.clone(), None);
    }
    let news = Query {
        source: "home".into(),
        account: Some(follows.pubkey.clone()),
        notifications: Some(true),
        ..Default::default()
    };
    let profile = Query {
        source: "profile".into(),
        pubkey: Some(newest.pubkey.clone()),
        ..Default::default()
    };
    let home = Query {
        source: "home".into(),
        account: Some(follows.pubkey.clone()),
        ..Default::default()
    };
    for query in [home, news, profile] {
        let converted = query.convert().expect("query");
        engine.input(
            p::Input::Open {
                sub: "s".into(),
                query: converted.clone(),
            },
            0,
        );
        engine.views.get_mut("s").expect("view").history_horizon = Some(1_600_000_000);
        let mut session = Session::default();
        session.queries.insert("s".into(), query);
        let rows = timeline_projected::subscription_rows(
            &session,
            "s",
            &engine,
            &converted,
            Some(1_600_000_000),
        );
        let expected = [
            (newest.id.clone(), 1_700_000_000_000),
            (old.id.clone(), 1_699_500_000_000),
            (last.id.clone(), 1_699_000_000_000),
        ];
        assert_eq!(rows, expected, "{:?}", converted.source);
        // The window the list draws from keeps the same rows.
        let view = engine.views.get("s").expect("view");
        let window: Vec<_> =
            crate::engine::time_window::events(&engine.store, view, &engine.private_lists)
                .into_iter()
                .map(|event| event.id.clone())
                .collect();
        assert!(window.contains(&old.id), "{:?}", converted.source);
    }
}
