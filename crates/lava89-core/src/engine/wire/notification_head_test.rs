use super::*;

#[test]
fn notification_head_visits_only_the_window_and_one_more_group_for_edges() {
    let mut e = Engine::new();
    let account = format!("{:064x}", 1);
    for i in 1..=100 {
        e.store
            .insert(raw(i, 2, i, 1, "note", vec![tag("p", &account)]), None);
    }
    let mut s = Session::default();
    s.queries.insert("n".into(), query_for(&account));
    for size in [0, 3, 77, 99, 100, 120] {
        s.windows.insert("n".into(), (None, 0, size));
        e.notification_candidates.set(0);
        assert_eq!(s.source_rows("n", &e).len(), size.min(100));
        assert_eq!(e.notification_candidates.get(), size.min(100));
        e.notification_candidates.set(0);
        assert_eq!(s.source_edges("n", &e), (true, size >= 100));
        assert_eq!(e.notification_candidates.get(), (size + 1).min(100));
    }
    s.windows.insert("n".into(), (None, 0, 2));
    s.head_tails.insert("n".into(), format!("{:064x}", 20));
    assert_eq!(s.source_rows("n", &e).len(), 81);
    assert_eq!(s.source_edges("n", &e), (true, false));
    assert_eq!(s.source_keys("n", &e).len(), 100);
    assert_eq!(unread_count(&e, &account), 100);
}

#[test]
fn notification_head_counts_eligible_groups_and_keeps_old_actors() {
    let mut e = Engine::new();
    let account = format!("{:064x}", 1);
    let target = format!("{:064x}", 900);
    for (i, actor, kind) in [(1, 2, 7), (2, 3, 1), (3, 4, 7), (4, 5, 7), (5, 1, 1)] {
        e.store.insert(
            raw(
                i,
                actor,
                i,
                kind,
                "+",
                vec![tag("p", &account), tag("e", &target)],
            ),
            None,
        );
    }
    let mut s = Session::default();
    s.queries.insert("n".into(), query_for(&account));
    s.windows.insert("n".into(), (None, 0, 1));
    let head = s.source_rows("n", &e);
    assert_eq!(head.len(), 1);
    assert_eq!(head[0]["actors"].as_array().expect("actors").len(), 3);
    assert_eq!(s.source_edges("n", &e), (true, false));
    s.windows.insert("n".into(), (None, 0, 2));
    assert_eq!(s.source_edges("n", &e), (true, true));
    assert_eq!(s.source_rows("n", &e)[0], head[0]);
}

#[test]
fn a_person_past_the_eighth_who_reacted_twice_counts_once() {
    let mut e = Engine::new();
    let parent = raw(100, 1, 1, 1, "parent", vec![]);
    let account = parent.pubkey.clone();
    e.store.insert(parent.clone(), None);
    // Ten people; the two oldest, past the eight that are sent, each reacted twice.
    for (id, actor) in (1..=10).map(|n| (n, n + 1)).chain([(11, 2), (12, 3)]) {
        let tags = vec![tag("p", &account), tag("e", &parent.id)];
        let at = if id > 10 { 1 } else { id + 1 };
        e.store.insert(raw(id, actor, at, 7, "+", tags), None);
    }
    let rows = rows_for(&e, &query_for(&account));
    assert_eq!(rows[0]["actors"].as_array().map(Vec::len), Some(8));
    assert_eq!(rows[0]["others"], 2);
}
