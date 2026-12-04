use super::*;
use crate::engine::{
    Engine,
    protocol::{Filters, Query, Source},
    settings,
    wire::actions::Action,
};
use serde_json::json;

type TestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;

fn request(n: u64) -> Request {
    Request {
        client: n,
        req: "r".into(),
    }
}

fn mute(account: &str, word: &str, on: bool, visibility: &str) -> TestResult<Edit> {
    let action: Action = serde_json::from_value(json!({
        "a": "mute", "as": account, "target": {"k": "word", "word": word},
        "on": on, "visibility": visibility,
    }))?;
    Edit::read(&action)?.ok_or_else(|| "expected staged action".into())
}

#[test]
fn account_and_target_settle_independently_at_their_deadlines() -> TestResult {
    let account = "a".repeat(64);
    let other = "b".repeat(64);
    let mut queue = Queue::default();
    assert_eq!(
        queue.stage(request(1), mute(&account, "Ada", true, "public")?, 10),
        Ok((12010, None))
    );
    assert_eq!(
        queue.stage(request(2), mute(&account, "Ada", false, "public")?, 20),
        Ok((12020, Some(request(1))))
    );
    assert_eq!(
        queue.stage(request(3), mute(&other, "Ada", true, "private")?, 25),
        Ok((12025, None))
    );
    assert!(!queue.cancel(&request(1), 30));
    assert!(queue.due(12019).is_empty());
    assert!(!queue.cancel(&request(2), 12020));
    let due = queue.due(12020);
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].edit.account, account);
    assert!(matches!(&due[0].edit.change, edit::Change::Mute(edit) if !edit.on));
    assert!(queue.cancel(&request(3), 12021));
    assert!(queue.due(12025).is_empty());
    assert!(queue.finish(&request(2)).is_some());
    assert!(queue.is_empty());
    Ok(())
}

#[test]
fn flush_uses_the_original_account_and_releases_same_list_writes_in_order() -> TestResult {
    let account = "a".repeat(64);
    let mut queue = Queue::default();
    queue.stage(request(2), mute(&account, "one", true, "public")?, 1)?;
    queue.stage(request(3), mute(&account, "two", true, "public")?, 2)?;
    queue.hurry(2, 3);
    let ready = queue.due(3);
    assert_eq!(ready[0].request, request(2));
    assert_eq!(ready[0].edit.account, account);
    assert!(queue.has_client(2));
    assert_eq!(queue.deadline(), None);
    assert!(queue.due(WINDOW_MS + 2).is_empty());
    queue.finish(&request(2));
    assert_eq!(queue.deadline(), Some(WINDOW_MS + 2));
    assert_eq!(queue.due(WINDOW_MS + 2)[0].request, request(3));
    Ok(())
}

#[test]
fn private_mutes_are_local_and_cancellation_restores_the_committed_projection() -> TestResult {
    let mut engine = Engine::new();
    let reader = "a".repeat(64);
    let other = "b".repeat(64);
    engine.preview_action_window(request(0), Some(mute(&reader, "quiet", true, "private")?));
    let (public, hidden) = engine
        .store
        .reader_mute_tags(&reader, &engine.private_lists);
    assert!(public.is_empty());
    assert_eq!(hidden, vec![vec!["word", "quiet"]]);
    assert!(settings::list_has(
        &engine.store,
        &engine.private_lists,
        Some(&reader),
        10000,
        "word",
        "quiet"
    ));
    assert!(!settings::list_has(
        &engine.store,
        &engine.private_lists,
        Some(&other),
        10000,
        "word",
        "quiet"
    ));
    assert!(engine.store.replaceable(&reader, 10000).is_none());
    assert!(engine.drain().is_empty());
    engine.preview_action_window(request(0), None);
    assert!(
        engine
            .store
            .reader_mute_tags(&reader, &engine.private_lists)
            .1
            .is_empty()
    );
    Ok(())
}

#[test]
fn follow_preview_is_visible_in_home_and_excluded_from_viewed_public_home() -> TestResult {
    let mut engine = Engine::new();
    let reader = "a".repeat(64);
    let actor = "b".repeat(64);
    let action: Action = serde_json::from_value(json!({
        "a": "follow", "as": reader, "pubkey": actor, "on": true,
    }))?;
    engine.preview_action_window(request(1), Edit::read(&action)?);
    let home = Query {
        source: Source::Home,
        account: Some(reader.clone()),
        target: None,
        filters: Filters::default(),
    };
    assert_eq!(
        crate::engine::query::local_filter(&engine.store, &home).authors,
        Some(vec![reader.clone(), actor])
    );
    assert_eq!(
        crate::engine::query::filter(&engine.store, &home).authors,
        Some(vec![reader.clone()])
    );
    let viewed = Query {
        source: Source::TheirHome,
        target: Some(reader.clone()),
        ..home
    };
    assert_eq!(
        crate::engine::query::local_filter(&engine.store, &viewed).authors,
        Some(vec![reader])
    );
    Ok(())
}

#[test]
fn prospective_removals_leave_retained_events_and_other_readers_intact() -> TestResult {
    let mut engine = Engine::new();
    let owner = "a".repeat(64);
    let other = "b".repeat(64);
    let event = "c".repeat(64);
    let address = format!("30030:{other}:fixture");
    let actions = [
        json!({"a":"bookmark","as":owner,"id":event,"on":false}),
        json!({"a":"pin","as":owner,"id":event,"on":false}),
        json!({"a":"publish","as":owner,"what":{"k":"delete","id":event}}),
        json!({"a":"emoji.edit","as":owner,"on":false,"change":{"type":"set","reference":address}}),
    ];
    for (i, action) in actions.into_iter().enumerate() {
        let action = serde_json::from_value(action)?;
        engine.preview_action_window(request(i as u64), Edit::read(&action)?);
    }
    for kind in [10001, 10003] {
        assert!(
            !engine
                .store
                .reader_tag_visible(&owner, kind, &["e", &event])
        );
        assert!(
            engine
                .store
                .reader_tag_visible(&other, kind, &["e", &event])
        );
    }
    assert!(engine.store.reader_deleted(&owner, &event));
    assert!(!engine.store.reader_deleted(&other, &event));
    assert!(
        !engine
            .store
            .reader_tag_visible(&owner, 10030, &["a", &address])
    );
    assert!(
        engine
            .store
            .reader_tag_visible(&owner, 10030, &["a", "another"])
    );
    for i in 0..4 {
        engine.preview_action_window(request(i), None);
    }
    assert!(
        engine
            .store
            .reader_tag_visible(&owner, 10001, &["e", &event])
    );
    assert!(
        engine
            .store
            .reader_tag_visible(&owner, 10003, &["e", &event])
    );
    assert!(
        engine
            .store
            .reader_tag_visible(&owner, 10030, &["a", &address])
    );
    assert!(!engine.store.reader_deleted(&owner, &event));
    assert!(engine.drain().is_empty());
    Ok(())
}
