use super::{
    super::{Output, Session, quote_state},
    profile_tests::{RELAY, event, project, tag},
};
use crate::{
    cache::{Record, merge_metadata, metadata_rows},
    engine::{Engine, protocol as p},
    prefetch::collect_window_near,
    store::Inserted,
};
use lava89_protocol::generate_secret_key;
use serde_json::json;
use std::sync::Arc;

#[test]
fn cold_kind_zero_request_and_late_revisions_update_the_delivered_row() {
    let mut engine = Engine::new();
    let key = generate_secret_key();
    let first = event(&key, 0, 1, r#"{"name":"first","about":"Initial"}"#, vec![]);
    let parent = event(
        &generate_secret_key(),
        1,
        2,
        "Profile quote",
        vec![tag(&first.pubkey, None)],
    );
    engine.store.insert(parent.clone(), None);
    engine.input(
        p::Input::Configure {
            relays: vec![RELAY.into()],
        },
        3000,
    );
    engine.input(p::Input::GlobalPolicy { enabled: false }, 3000);
    let mut session = Session::default();
    session.queries.insert(
        "global".into(),
        super::super::Query {
            source: "global".into(),
            ..Default::default()
        },
    );
    engine.input(
        p::Input::Open {
            sub: "global".into(),
            query: p::Query::default(),
        },
        3000,
    );
    engine.network.tick(3002);
    for result in engine.drain() {
        session.output(result, &engine);
    }
    assert_eq!(
        session.delivered["global"][0]["quotes"][0]["state"],
        "loading"
    );
    assert!(engine.network.requests.values().any(|request| {
        let f = &request.page_filter;
        f.kinds.as_deref() == Some(&[0])
            && f.authors.as_deref() == Some(std::slice::from_ref(&first.pubkey))
            && f.tags.is_empty()
            && f.limit == Some(1)
    }));
    for request in engine.network.requests.values_mut().filter(|request| {
        request.page_filter.kinds.as_deref() == Some(&[0])
            && request.page_filter.authors.as_deref() == Some(std::slice::from_ref(&first.pubkey))
    }) {
        request.eose = true;
    }
    session.output(
        p::Output::Fresh {
            sub: "global".into(),
            count: 0,
            own_head: false,
        },
        &engine,
    );
    assert_eq!(
        session.delivered["global"][0]["quotes"][0]["state"],
        "missing"
    );
    let next = event(
        &key,
        0,
        2,
        json!({
            "display_name":"Fresh profile","name":"fixture","nip05":"fixture@example.test",
            "picture":"https://example.test/avatar.png","about":"x".repeat(300),
        })
        .to_string(),
        vec![],
    );
    let cold = [Arc::new(parent.clone())];
    for (i, valid) in [first, next].into_iter().enumerate() {
        engine.enqueue(RELAY.into(), valid.clone());
        engine.tick(4000 + i as u64 * 1000);
        let updated = engine
            .drain()
            .into_iter()
            .flat_map(|o| session.output(o, &engine))
            .any(|o| {
                matches!(o, Output::Patch { ops, .. } if ops.iter().any(|op| {
                    op["op"] == "update" && op["row"]["quotes"][0]["id"] == valid.id
                }))
            });
        assert!(updated);
        assert!(
            collect_window_near(&cold, &engine.store, None, |_| true)
                .addresses
                .is_empty()
        );
    }
    let malformed = event(&key, 0, 3, r#"{"raw-private-fixture":"broken""#, vec![]);
    assert_eq!(
        engine.store.insert(malformed, None),
        Inserted::InvalidMetadata
    );
    let row = &project(&engine, &parent);
    let quote = &row["quotes"][0];
    assert_eq!(quote["author"]["name"], "Fresh profile");
    assert_eq!(quote["author"]["nip05"], "fixture@example.test");
    assert_eq!(
        quote["author"]["picture"],
        "https://example.test/avatar.png"
    );
    assert_eq!(quote["address"]["handle"], "fixture");
    assert_eq!(quote["address"]["summary"], "x".repeat(160));
    assert_eq!(quote["segments"], json!([]));
    assert!(!row.to_string().contains("raw-private-fixture"));
}

#[test]
fn profile_checkpoint_prefers_a_valid_revision_in_both_arrival_orders() {
    let key = generate_secret_key();
    let valid = event(&key, 0, 1, r#"{"display_name":"Warm quote"}"#, vec![]);
    let invalid = event(&key, 0, 2, "[", vec![]);
    let parent = event(
        &generate_secret_key(),
        1,
        3,
        "Quote from cache",
        vec![tag(&valid.pubkey, None)],
    );
    let record = |event| Record::verified(event).unwrap_or_else(|_| unreachable!());
    for order in [[&invalid, &valid], [&valid, &invalid]] {
        let mut engine = Engine::new();
        for metadata in order {
            engine.store.insert(metadata.clone(), None);
        }
        assert_eq!(project(&engine, &parent)["quotes"][0]["id"], valid.id);
        let records = order.map(record);
        let checkpoint = merge_metadata(None, &records).unwrap_or_else(|_| unreachable!());
        let rows = metadata_rows(Some(&checkpoint)).unwrap_or_else(|_| unreachable!());
        let mut warm = Engine::new();
        warm.restore_cache(&rows);
        assert_eq!(
            project(&warm, &parent)["quotes"][0]["author"]["name"],
            "Warm quote"
        );
    }
}

#[test]
fn scoped_person_mutes_cover_unresolved_and_hydrated_profile_quotes() {
    let mut engine = Engine::new();
    let target = event(
        &generate_secret_key(),
        0,
        1,
        r#"{"name":"Covered fixture"}"#,
        vec![],
    );
    let parent = event(
        &generate_secret_key(),
        1,
        1,
        "Profile quote",
        vec![tag(&target.pubkey, None)],
    );
    let policy = event(
        &generate_secret_key(),
        10000,
        1,
        "",
        vec![vec!["p".into(), target.pubkey.clone()]],
    );
    engine.store.insert(policy.clone(), None);
    let scope = p::Query {
        source: p::Source::TheirHome,
        target: Some(policy.pubkey.clone()),
        ..Default::default()
    };
    for hydrated in [false, true] {
        if hydrated {
            engine.store.insert(target.clone(), None);
        }
        for (account, scope, reason) in [
            (Some(policy.pubkey.as_str()), None, "muted-person"),
            (None, Some(&scope), "their-muted-person"),
        ] {
            let mut row = project(&engine, &parent);
            quote_state::settle_inner(&mut row, &engine, account, scope, true);
            let quote = &row["quotes"][0];
            assert_eq!(quote["state"], "muted");
            assert_eq!(quote["reason"], reason);
            assert!(quote.get("author").is_none());
            assert!(!row.to_string().contains("Covered fixture"));
        }
    }
}
