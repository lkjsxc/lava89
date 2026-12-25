use super::*;

fn engine() -> Engine {
    let mut e = Engine::new();
    e.open_view("s".into(), Query::default(), true, None, false, 100_000);
    e
}

fn query(source: Source) -> Query {
    Query {
        source,
        account: Some(id(1)),
        target: (source == Source::Profile).then(|| id(2)),
        ..Default::default()
    }
}

#[test]
fn head_decodes_only_the_window_and_prefetch_evidence() {
    let mut e = engine();
    let mut next = 10;
    for count in [200, 2000] {
        for n in next..10 + count {
            e.store.insert(event(n, 2, 1, vec![tag("p", 1)]), None);
        }
        next = 10 + count;
        for source in [Source::Notifications, Source::Profile] {
            let v = e.views.get_mut("s").expect("view");
            v.query = query(source);
            v.after = 39;
            v.history_horizon = (source == Source::Notifications).then_some(5);
            WALKED.set(0);
            let window = build(&e.store, &e.network, v, true, &e.private_lists);
            assert_eq!(window.events.len(), 40);
            assert_eq!(WALKED.get(), 40 + candidates::LOOKAHEAD);
            same(
                &window,
                &reference(&e.store, &e.network, v, true, &e.private_lists),
            );
        }
    }
}

#[test]
fn decoded_windows_match_full_selection_with_ties_mutes_and_missing_targets() {
    let mut e = engine();
    for item in [
        event(1, 1, 10000, vec![]),
        event(10, 2, 1, vec![tag("p", 1)]),
        event(11, 2, 1, vec![tag("e", 10), tag("p", 1)]),
        event(12, 2, 6, vec![tag("e", 10), tag("p", 1)]),
        event(13, 2, 6, vec![tag("e", 90), tag("p", 1)]),
        event(14, 2, 7, vec![tag("e", 12), tag("p", 1)]),
        event(15, 2, 1, vec![tag("p", 3)]),
        event(16, 1, 1, vec![tag("p", 1)]),
        event(17, 2, 30023, vec![]),
        event(18, 3, 7, vec![tag("e", 10), tag("p", 1)]),
    ] {
        e.store.insert(item, None);
    }
    let v = e.views.get_mut("s").expect("view");
    for source in [Source::Notifications, Source::Profile] {
        for muted in [false, true] {
            e.private_lists.clear();
            if muted {
                e.private_lists.insert(id(1), vec![tag("p", 2)]);
            }
            v.query = query(source);
            for types in [None, Some(vec!["reactions".into()])] {
                v.query.filters.types = types;
                for horizon in [None, Some(6)] {
                    v.history_horizon = horizon;
                    for sought in [0, 10, 11, 13, 14, 16, 18, 99] {
                        for through in [false, true] {
                            v.head_through = through.then(|| id(sought));
                            v.anchor = (!through && sought != 0).then(|| id(sought));
                            v.before = 1;
                            v.after = 1;
                            let actual = candidates::select(&e.store, v, true, &e.private_lists)
                                .expect("ordered source");
                            same(
                                &actual,
                                &reference(&e.store, &e.network, v, true, &e.private_lists),
                            );
                        }
                    }
                }
            }
        }
    }
    e.private_lists.clear();
    v.history_horizon = None;
    v.query = query(Source::Notifications);
    v.head_through = None;
    v.anchor = Some(format!("notification:reaction:{}:note 18", id(10)));
    assert!(candidates::select(&e.store, v, true, &e.private_lists).is_none());
    same(
        &build(&e.store, &e.network, v, true, &e.private_lists),
        &reference(&e.store, &e.network, v, true, &e.private_lists),
    );
    v.anchor = None;
    v.query = query(Source::Profile);
    for show in [
        "posts",
        "all",
        "reposts",
        "reactions",
        "relays",
        "zaps",
        "zaps-sent",
        "napplets",
    ] {
        v.query.filters.show = Some(show.into());
        assert_eq!(
            candidates::select(&e.store, v, true, &e.private_lists).is_some(),
            show == "posts"
        );
        same(
            &build(&e.store, &e.network, v, true, &e.private_lists),
            &reference(&e.store, &e.network, v, true, &e.private_lists),
        );
    }
}
