use super::{Query, Session};
use crate::engine::{Engine, protocol};
use lava89_protocol::NostrEvent;
use serde_json::Value;

fn rows(e: &Engine, q: Query, builds: usize) -> Vec<Value> {
    let mut session = Session::default();
    session.queries.insert("v".to_owned(), q);
    let before = e.store.signed_weight_builds.get();
    let found = session.project_source("v", e, false);
    assert_eq!(e.store.signed_weight_builds.get() - before, builds);
    found
}

#[test]
fn source_weights_only_build_for_weighted_rows() {
    let mut e = Engine::new();
    let owner = "a".repeat(64);
    let public = "b".repeat(64);
    let second = "c".repeat(64);
    let query = |source: &str| Query {
        account: Some(owner.clone()),
        source: source.to_owned(),
        ..Default::default()
    };
    for source in [
        "home",
        "global",
        "channel",
        "pins",
        "bookmarks",
        "relays",
        "diagnostics",
    ] {
        rows(&e, query(source), 0);
    }
    assert!(rows(&e, query("following"), 0).is_empty());
    assert!(rows(&e, query("followers"), 0).is_empty());
    assert!(rows(&e, query("list"), 0).is_empty());
    assert!(
        rows(
            &e,
            Query {
                text: Some("".into()),
                ..query("people")
            },
            0
        )
        .is_empty()
    );
    e.store.insert(
        NostrEvent {
            kind: 3,
            pubkey: owner.clone(),
            created_at: 1,
            id: "1".repeat(64),
            sig: "0".repeat(128),
            content: String::new(),
            tags: vec![
                vec!["p".into(), second.clone()],
                vec!["p".into(), public.clone()],
            ],
        },
        None,
    );
    let following = rows(&e, query("following"), 1);
    assert_eq!(
        following
            .iter()
            .map(|r| (&r["key"], r["weight"].as_u64()))
            .collect::<Vec<_>>(),
        vec![
            (&Value::from(second.clone()), Some(32)),
            (&Value::from(public.clone()), Some(32))
        ]
    );
    let people = rows(
        &e,
        Query {
            text: Some("".into()),
            ..query("people")
        },
        1,
    );
    assert_eq!(people[0]["key"], public);
    assert_eq!(people[1]["key"], second);
    let profile = rows(
        &e,
        Query {
            pubkey: Some(public.clone()),
            ..query("profile")
        },
        1,
    );
    assert_eq!(profile[0]["key"], format!("profile:{public}"));
    assert_eq!(profile[0]["weight"], 32);
}

#[test]
fn replan_shares_account_weights_between_visible_views_and_routes() {
    let mut e = Engine::new();
    e.network.configure(vec!["wss://a.test/".into()], 1);
    for (sub, account, target) in [("a1", "a", "1"), ("a2", "a", "2"), ("b", "b", "3")] {
        let query = protocol::Query {
            source: protocol::Source::Profile,
            account: Some(account.repeat(64)),
            target: Some(target.repeat(64)),
            ..Default::default()
        };
        e.input(
            protocol::Input::Open {
                sub: sub.into(),
                query,
            },
            1,
        );
    }
    let before = e.store.signed_weight_builds.get();
    e.replan(2);
    assert_eq!(e.store.signed_weight_builds.get() - before, 2);
    for (sub, target) in [("a1", "1"), ("a2", "2"), ("b", "3")] {
        assert!(e.network.requests.values().any(|r| {
            r.members.contains(sub)
                && r.page_filter.kinds.as_deref() == Some(&[0])
                && r.page_filter
                    .authors
                    .iter()
                    .flatten()
                    .any(|key| *key == target.repeat(64))
        }));
    }
}
