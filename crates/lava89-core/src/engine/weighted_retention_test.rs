use super::*;
use crate::{
    engine::protocol::{Input, Query, Source},
    store::Store,
};
use lava89_protocol::NostrEvent;

fn event(id: u64, author: u64, kind: u64) -> NostrEvent {
    NostrEvent {
        id: format!("{id:064x}"),
        pubkey: format!("{author:064x}"),
        created_at: 1,
        kind,
        tags: vec![],
        content: if kind == 0 {
            r#"{"name":"visible"}"#.into()
        } else {
            String::new()
        },
        sig: "0".repeat(128),
    }
}

fn pressure(source: Source) {
    let mut engine = Engine::new();
    engine.store = Store::with_caps(8, 3).weight_retention();
    let profile = event(1, 7, 0);
    let mut note = event(20, 7, 1);
    note.created_at = 1_799_999_999;
    let mut follows = event(30, 8, 3);
    follows.tags = vec![vec!["p".into(), note.pubkey.clone()]];
    for event in [&profile, &note, &follows] {
        engine.store.insert_deferred(event.clone(), None);
    }
    engine.input(
        Input::Open {
            sub: "visible".into(),
            query: Query {
                source,
                account: Some(if source == Source::Home {
                    follows.pubkey.clone()
                } else {
                    format!("{:064x}", 9)
                }),
                target: (source == Source::TheirHome).then(|| follows.pubkey.clone()),
                ..Default::default()
            },
        },
        1_800_000_000_000,
    );
    assert!(
        engine.views["visible"]
            .rows
            .iter()
            .any(|row| row.id == note.id)
    );
    engine.store.insert_deferred(event(10, 11, 0), None);
    engine.store.insert_deferred(event(11, 12, 0), None);
    engine.trim_store();
    assert!(
        engine.store.get(&profile.id).is_some(),
        "a painted name is recently accessed"
    );
    assert!(
        engine.store.get(&follows.id).is_some(),
        "the visible Home keeps its author source"
    );
    assert!(engine.store.get(&note.id).is_some());
    assert_eq!(
        engine.store.len(),
        3,
        "unrelated metadata pays for the pressure"
    );
    if source == Source::TheirHome {
        let input = engine.retention_inputs();
        assert!(
            !input.own.contains(&follows.pubkey),
            "public targets are not owned accounts"
        );
    }
}

#[test]
fn both_home_sources_keep_painted_names_and_follow_dependencies_under_pressure() {
    pressure(Source::Home);
    pressure(Source::TheirHome);
}

#[test]
fn their_home_holds_public_mutes_without_pinning_other_account_lists() {
    let mut engine = Engine::new();
    engine.store = Store::with_caps(8, 3).weight_retention();
    let mut follows = event(10, 8, 3);
    follows.tags = vec![vec!["p".into(), format!("{:064x}", 7)]];
    let policy = event(1, 8, 10000);
    let bookmarks = event(2, 8, 10003);
    engine.store.insert_deferred(bookmarks.clone(), None);
    engine.store.insert_deferred(follows.clone(), None);
    engine.store.insert_deferred(policy.clone(), None);
    engine.input(
        Input::Open {
            sub: "their".into(),
            query: Query {
                source: Source::TheirHome,
                target: Some(follows.pubkey.clone()),
                ..Default::default()
            },
        },
        1_800_000_000_000,
    );
    let input = engine.retention_inputs();
    assert_eq!(input.affinity.get(&format!("{:064x}", 7)), Some(&32));
    assert!(!input.own.contains(&follows.pubkey));
    assert!(input.held.contains(&policy.id));
    engine.store.insert_deferred(event(20, 11, 0), None);
    engine.trim_store();
    assert!(engine.store.get(&follows.id).is_some());
    assert!(
        engine.store.get(&policy.id).is_some(),
        "target public mutes are a visible read dependency"
    );
    assert!(
        engine.store.get(&bookmarks.id).is_none(),
        "no account-wide target pin"
    );
}

#[test]
fn ordinary_home_and_their_home_share_owner_and_followed_authors() {
    let mut store = Store::new(8);
    let owner = event(1, 2, 1);
    let followed = event(2, 3, 1);
    let mut list = event(3, 2, 3);
    list.tags = vec![
        vec!["p".into(), owner.pubkey.clone()],
        vec!["p".into(), followed.pubkey.clone()],
    ];
    for event in [&owner, &followed, &list] {
        store.insert(event.clone(), None);
    }
    let home = Query {
        source: Source::Home,
        account: Some(owner.pubkey.clone()),
        ..Default::default()
    };
    let their = Query {
        source: Source::TheirHome,
        target: Some(owner.pubkey.clone()),
        ..Default::default()
    };
    assert_eq!(
        crate::engine::query::filter(&store, &home).authors,
        crate::engine::query::filter(&store, &their).authors
    );
    let ids = |query: &Query| {
        crate::engine::query::events(&store, query)
            .into_iter()
            .map(|event| event.id.clone())
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(&home), ids(&their));
    assert_eq!(ids(&their).len(), 2);
}

#[test]
fn thin_hints_leave_observed_capacity_and_durable_costs_unchanged() {
    use crate::optimizer::link::Hint;
    let mut engine = Engine::new();
    let mut note = event(1, 1, 1);
    note.content = "retained body ".repeat(2_000);
    engine.store.insert_deferred(note.clone(), None);
    let baseline = engine.durable_retention_observation(60_000).events[&note.id];
    let observed = engine.network.optimizer.link.observed_state();
    for hint in [Some(Hint::VeryThin), Some(Hint::Thin), None] {
        engine.input(Input::LinkHint { hint }, 60_000);
        assert_eq!(engine.network.optimizer.link.observed_state(), observed);
        assert_eq!(engine.network.optimizer.link.observed_state().samples, 0);
        let actual = engine.durable_retention_observation(60_000).events[&note.id];
        assert_eq!(
            (actual.minute, actual.weight, actual.refetch),
            (baseline.minute, baseline.weight, baseline.refetch)
        );
    }
    // Real capacity observations still change recovery cost; only the advisory hint is excluded.
    for second in 0..4 {
        engine
            .network
            .optimizer
            .link
            .observe_bucket(second, 6_250, true);
    }
    assert_eq!(
        engine
            .network
            .optimizer
            .link
            .observed_state()
            .throughput_bps,
        6_250
    );
    assert!(
        engine.durable_retention_observation(60_000).events[&note.id].refetch > baseline.refetch
    );
}

#[test]
fn a_write_observes_its_own_rows_exactly_and_no_others() {
    let mut engine = Engine::new();
    let rows: Vec<_> = [(1, 0), (2, 1), (3, 5), (4, 4)]
        .into_iter()
        .map(|(id, kind)| {
            let event = event(id, id, kind);
            engine.store.insert_deferred(event.clone(), None);
            crate::cache::Record {
                id: event.id,
                created_at: event.created_at,
                kind: Some(kind),
                raw: String::new(),
                receipt: None,
            }
        })
        .collect();
    for id in 100..400 {
        engine.store.insert_deferred(event(id, id, 1), None);
    }
    engine.store.mark_read(&rows[1].id);
    let whole = engine.durable_retention_observation(60_000);
    let written = engine.durable_write_observation(60_000, &rows);
    assert!(whole.events.len() > 300);
    assert_eq!(written.events.len(), rows.len());
    assert_eq!(written.minute, whole.minute);
    for row in &rows {
        let (a, b) = (written.events[&row.id], whole.events[&row.id]);
        assert_eq!(
            (a.minute, a.weight, a.refetch),
            (b.minute, b.weight, b.refetch)
        );
    }
}
