#![allow(clippy::expect_used)]
use super::*;
use crate::engine::wire::{Session, notification_watermark, unread_count};
fn raw(
    id: u64,
    actor: u64,
    at: u64,
    kind: u64,
    content: &str,
    tags: Vec<Vec<String>>,
) -> lava89_protocol::NostrEvent {
    // Store-level fixture intentionally bypasses signature verification.
    lava89_protocol::NostrEvent {
        id: format!("{id:064x}"),
        pubkey: format!("{actor:064x}"),
        created_at: at,
        kind,
        tags,
        content: content.into(),
        sig: "00".repeat(64),
    }
}
fn query_for(account: &str) -> Query {
    Query {
        source: "notifications".into(),
        account: Some(account.into()),
        ..Default::default()
    }
}
fn tag(k: &str, v: &str) -> Vec<String> {
    vec![k.into(), v.into()]
}
fn rows_for(e: &Engine, q: &Query) -> Vec<Value> {
    let mut session = Session::default();
    session.queries.insert("news".into(), q.clone());
    session.windows.insert("news".into(), (None, 0, 800));
    session.source_rows("news", e)
}
fn parity(e: &Engine, q: &Query, account: &str, count: usize) {
    assert_eq!(unread_count(e, account), count);
    assert_eq!(
        rows_for(e, q)
            .iter()
            .filter(|row| row["unread"] == true)
            .count(),
        count
    );
}
#[test]
fn badge_has_no_cards_and_window_projects_only_selected_groups() {
    let mut e = Engine::new();
    let account = "aa".repeat(32);
    let q = query_for(&account);
    for i in 1..=1000 {
        e.store
            .insert(raw(i, 2, i, 1, "fixture", vec![tag("p", &account)]), None);
    }
    let mut session = Session::default();
    session.queries.insert("news".into(), q);
    session
        .windows
        .insert("news".into(), (Some(format!("{:064x}", 500)), 3, 7));
    e.notification_cards.set(0);
    assert_eq!(unread_count(&e, &account), 1000);
    let summary = group_index(&query_for(&account), &e, None, false, None);
    assert!(
        summary
            .iter()
            .all(|group| group.members.is_empty() && group.unread)
    );
    assert_eq!(e.notification_cards.get(), 0);
    assert_eq!(session.project_source("news", &e, false).len(), 1000);
    assert_eq!(e.notification_cards.get(), 0);
    let rows = session.source_rows("news", &e);
    assert_eq!(rows.len(), 10);
    assert_eq!(e.notification_cards.get(), 10);
    assert_eq!(rows[3]["key"], format!("{:064x}", 500));
    assert!(
        rows.iter()
            .all(|row| row["note"].is_object() && row["unread"] == true)
    );
    let mut mixed = query_for(&account);
    mixed.source = "home".into();
    mixed.notifications = Some(true);
    session.queries.insert("news".into(), mixed);
    e.notification_cards.set(0);
    assert_eq!(session.project_source("news", &e, false).len(), 1000);
    assert_eq!(e.notification_cards.get(), 0);
    let mixed_rows = session.source_rows("news", &e);
    assert_eq!(mixed_rows.len(), 10);
    assert_eq!(e.notification_cards.get(), 10);
    assert_eq!(mixed_rows[3]["key"], format!("{:064x}", 500));
}
#[test]
fn grouped_duplicate_actors_ties_late_parent_mute_and_deletion_match_badge() {
    let mut e = Engine::new();
    let parent = raw(100, 1, 1, 1, "parent", vec![]);
    let account = parent.pubkey.clone();
    let q = query_for(&account);
    let reaction = |id, actor| {
        raw(
            id,
            actor,
            5,
            7,
            "+",
            vec![tag("p", &account), tag("e", &parent.id)],
        )
    };
    e.store.insert(reaction(1, 2), None);
    e.store.insert(reaction(2, 2), None);
    e.store.insert(reaction(3, 3), None);
    let reply = raw(
        4,
        4,
        5,
        1,
        "reply",
        vec![
            tag("p", &account),
            vec!["e".into(), parent.id.clone(), "".into(), "reply".into()],
        ],
    );
    e.store.insert(reply.clone(), None);
    parity(&e, &q, &account, 2);
    let before = rows_for(&e, &q);
    assert_eq!(before[0]["type"], "mention");
    assert_eq!(before[1]["actors"].as_array().expect("actors").len(), 2);
    let (at, ties) = notification_watermark(&e, &account);
    e.seen.insert(account.clone(), at);
    e.notification_ties.insert(account.clone(), ties);
    parity(&e, &q, &account, 0);
    e.store.insert(reaction(5, 2), None);
    parity(&e, &q, &account, 1);
    e.store.insert(parent.clone(), None);
    parity(&e, &q, &account, 1);
    let after = rows_for(&e, &q);
    assert!(
        after
            .iter()
            .any(|r| r["key"] == reply.id && r["type"] == "reply")
    );
    assert_eq!(after[0]["actors"].as_array().expect("actors").len(), 2);
    e.store.insert(
        raw(101, 1, 6, 10000, "", vec![tag("p", &format!("{:064x}", 2))]),
        None,
    );
    parity(&e, &q, &account, 0);
    // Delete the actor's unread event; deletion cannot resurrect a group.
    e.store.insert(
        raw(102, 2, 7, 5, "", vec![tag("e", &format!("{:064x}", 5))]),
        None,
    );
    parity(&e, &q, &account, 0);
}

#[test]
fn mixed_ordinal_keys_keep_note_placement_and_hydrate_only_the_requested_window() {
    let mut e = Engine::new();
    let account = format!("{:064x}", 1);
    let followed = format!("{:064x}", 2);
    e.store
        .insert(raw(200, 1, 1, 3, "", vec![tag("p", &followed)]), None);
    for i in 1..=100 {
        e.store.insert(raw(i, 2, i, 1, "ordinary", vec![]), None);
    }
    let own = raw(101, 1, 101, 1, "own", vec![]);
    let own_key = own.id.clone();
    e.store.insert(own, None);
    let q = Query {
        source: "home".into(),
        account: Some(account),
        notifications: Some(true),
        ..Default::default()
    };
    let mut s = Session::default();
    s.queries.insert("h".into(), q);
    s.windows
        .insert("h".into(), (Some(format!("{:064x}", 50)), 1, 2));
    let compact = s.source_keys("h", &e);
    assert_eq!(compact.len(), 101);
    assert_eq!(compact[0]["key"], own_key);
    assert!(compact.iter().all(|r| r.get("segments").is_none()));
    assert_eq!(s.source_fresh("h", &e), (50, true));
    let selected = s.source_rows("h", &e);
    assert_eq!(selected.len(), 3);
    for (index, row) in selected.iter().enumerate() {
        assert_eq!(row["key"], compact[50 + index]["key"]);
        assert!(row["segments"].is_array());
        assert_eq!(row["at"], compact[50 + index]["at"]);
    }
}

#[test]
fn compact_mentions_match_decoded_cards_with_ties_bounds_and_mutes() {
    let mut e = Engine::new();
    let account = format!("{:064x}", 1);
    let mut q = query_for(&account);
    for (id, actor, at) in [(1, 2, 1), (2, 2, 2), (3, 3, 2), (4, 1, 2), (5, 2, 3)] {
        e.store.insert(
            raw(id, actor, at, 1, "mention", vec![tag("p", &account); 2]),
            None,
        );
    }
    e.seen.insert(account.clone(), 2000);
    e.notification_ties
        .insert(account.clone(), [format!("{:064x}", 3)].into());
    q.until = Some(2000);
    let fast = index(&q, &e, Some(2));
    assert_eq!(fast.len(), 2);
    assert!(
        fast.iter()
            .all(|g| g.mention.is_some() && g.members.is_empty())
    );
    assert!(!fast[0].unread && fast[1].unread);
    assert_eq!(fast[0].key, format!("{:064x}", 3));
    assert_eq!(fast[1].key, format!("{:064x}", 2));
    let summary = group_index(&q, &e, Some(2), false, None);
    assert!(
        summary
            .iter()
            .all(|g| g.mention.is_none() && g.members.is_empty())
    );
    q.types = Some(vec!["mention".into()]);
    let slow = index(&q, &e, Some(2));
    assert_eq!(slow.len(), fast.len());
    for (a, b) in fast.iter().zip(&slow) {
        assert!(b.mention.is_none());
        assert_eq!(a.note_id(), b.note_id());
        assert_eq!(a.placement(), b.placement());
        assert_eq!(a.card(&e, &account), b.card(&e, &account));
    }
    q.types = None;
    q.text = Some("absent".into());
    assert!(index(&q, &e, None).is_empty());
    q.text = None;
    let mute = raw(6, 1, 4, 10000, "", vec![]);
    e.private_lists
        .insert(mute.id.clone(), vec![tag("p", &format!("{:064x}", 2))]);
    e.store.insert(mute, None);
    let muted = index(&q, &e, None);
    assert_eq!(muted.len(), 1);
    assert_eq!(muted[0].key, fast[0].key);
    assert_eq!(unread(&q, &e), 0);
}

#[path = "notification_head_test.rs"]
mod head;
#[path = "notification_mutes_test.rs"]
mod mutes;
