#![allow(clippy::expect_used)]
use super::*;
use crate::engine::{Engine, protocol::InitialWindow};
use lava89_protocol::NostrEvent;

fn id(n: u64) -> String {
    format!("{n:064x}")
}

fn event(n: u64, author: u64, kind: u64, at: u64, tags: Vec<Vec<String>>) -> NostrEvent {
    NostrEvent {
        id: id(n),
        pubkey: id(author),
        created_at: at,
        kind,
        tags,
        content: if kind == 0 {
            r#"{"name":"known"}"#.into()
        } else {
            "note".into()
        },
        sig: "0".repeat(128),
    }
}

fn tag(name: &str, n: u64) -> Vec<String> {
    vec![name.into(), id(n)]
}

// Exercise the exact render helper with a freshly selected window. The forced
// projection is an independent oracle even on the expected reuse steps.
fn project(engine: &mut Engine, reuse: bool) -> Vec<rows::Row> {
    let v = engine.views.get_mut("feed").expect("opened feed");
    let events = super::super::time_window::events(&engine.store, v, &engine.private_lists);
    let selected = super::super::windows::selection(
        &engine.store,
        &engine.network,
        v,
        true,
        &events,
        &engine.private_lists,
    );
    let window = &events[selected.raw];
    assert_eq!(window.len(), 1, "fixture keeps one raw row");
    assert_eq!(window[0].id, id(10), "mutation must not move the row");
    let (actual, reused) = rows(
        &engine.store,
        v,
        window,
        &selected.held,
        &engine.private_lists,
        false,
    );
    assert_eq!(reused, reuse, "{:?}", v.query.source);
    let expected: Vec<_> = window
        .iter()
        .zip(selected.held.iter().copied())
        .filter(|(_, h)| global::has_slot(*h))
        .map(|(event, h)| {
            if let Some(reason) = h.and_then(global::Held::reason) {
                super::super::visibility::covered_row(&engine.store, event, reason)
            } else {
                rows::row_with_query(&engine.store, event, &v.query, 0, &engine.private_lists)
            }
        })
        .collect();
    assert_eq!(actual, expected);
    v.rows = actual.clone();
    actual
}

#[test]
fn ordinary_feeds_reuse_only_unchanged_native_dependencies() {
    for source in [Source::Home, Source::Global, Source::Notifications] {
        let mut engine = Engine::new();
        // The same signed note fits all three feeds; it quotes an absent ID.
        let note = event(10, 2, 1, 100, vec![tag("p", 1), tag("q", 11)]);
        engine
            .store
            .insert(event(1, 1, 3, 1, vec![tag("p", 2)]), None);
        engine.store.insert(note, None);
        engine.open_view(
            "feed".into(),
            Query {
                source,
                account: Some(id(1)),
                ..Default::default()
            },
            true,
            Some(InitialWindow {
                anchor: None,
                before: 0,
                after: 0,
            }),
            false,
            100_000,
        );
        let initial = project(&mut engine, true);
        assert_eq!(initial.len(), 1);
        assert_eq!(initial[0].author.name, id(2));
        assert!(initial[0].content.iter().any(|part| matches!(part,
            rows::Segment::Quote { id: target, row: None, .. } if *target == id(11))));

        // A new profile, an old note and an unrelated indexed reference all
        // advance revision without touching this feed's row dependency keys.
        let revision = engine.store.revision();
        engine.store.insert(event(20, 3, 0, 30, vec![]), None);
        engine
            .store
            .insert(event(21, 3, 1, 31, vec![tag("e", 99)]), None);
        assert!(engine.store.revision() > revision);
        assert_eq!(project(&mut engine, true), initial);

        engine.store.insert(event(22, 2, 0, 40, vec![]), None);
        let metadata = project(&mut engine, false);
        assert_eq!(metadata[0].author.name, "known");
        assert_eq!(project(&mut engine, true), metadata);

        // A reply affects the reverse index of the selected ID, not membership.
        engine
            .store
            .insert(event(23, 3, 1, 41, vec![tag("e", 10)]), None);
        let counts = project(&mut engine, false);
        assert_eq!(counts[0].counts.replies, metadata[0].counts.replies + 1);
        assert_eq!(project(&mut engine, true), counts);

        // A missing quote's ID was captured even though the lookup returned None.
        engine.store.insert(event(11, 3, 1, 42, vec![]), None);
        let reference = project(&mut engine, false);
        assert!(reference[0].content.iter().any(|part| matches!(part,
            rows::Segment::Quote { id: target, row: Some(_), .. } if *target == id(11))));
        assert_eq!(project(&mut engine, true), reference);

        // Unknown store changes and no-revision local previews fail closed.
        engine
            .store
            .insert(event(24, 3, 7, 43, vec![tag("e", 10)]), None);
        let reaction = project(&mut engine, false);
        assert_eq!(
            reaction[0].counts.reactions,
            reference[0].counts.reactions + 1
        );
        engine.store.projection_barrier();
        assert_eq!(project(&mut engine, false), reaction);
    }
}

#[test]
fn journal_gap_and_overflow_fail_closed() {
    let mut store = Store::new(4096);
    let (_, proof) = store.capture_projection(|| store.get(&id(1)));
    let mut proof = proof.expect("captured dependencies");
    for n in 100..300 {
        store.insert(event(n, 4, 1, n, vec![]), None);
    }
    assert!(!store.projection_unchanged(&mut proof));
    let (_, overflow) = store.capture_projection(|| {
        for n in 1..=3000 {
            let _ = store.get(&id(n));
        }
    });
    assert!(overflow.is_none());
}

// Render through the exact helper (never `full`) and compare with a fresh Order.
fn render(engine: &mut Engine) -> (Vec<rows::Row>, bool) {
    let v = engine.views.get_mut("feed").expect("opened feed");
    let events = super::super::time_window::events(&engine.store, v, &engine.private_lists);
    let selected = super::super::windows::selection(
        &engine.store,
        &engine.network,
        v,
        true,
        &events,
        &engine.private_lists,
    );
    let window = &events[selected.raw];
    assert_eq!(window.len(), 1, "fixture keeps one raw row");
    assert_eq!(window[0].id, id(10), "the horizon must not move the row");
    let (actual, reused) = rows(
        &engine.store,
        v,
        window,
        &selected.held,
        &engine.private_lists,
        false,
    );
    let order = super::super::time_window::Order::for_view(&engine.store, v, &engine.private_lists);
    assert_eq!(actual, vec![order.row(&window[0])], "fresh Order oracle");
    v.rows = actual.clone();
    (actual, reused)
}

fn named(row: &rows::Row) -> Vec<(String, String)> {
    let named = row.reposts.iter();
    named
        .map(|r| (r.author.pubkey.clone(), r.act.clone()))
        .collect()
}

#[test]
fn a_horizon_only_change_renames_reposters_on_an_unchanged_store() {
    let mut engine = Engine::new();
    let store = &mut engine.store;
    store.insert(event(1, 1, 3, 1, vec![tag("p", 2), tag("p", 3)]), None);
    store.insert(event(10, 9, 1, 50, vec![]), None);
    // 2 reposted before the first bound, 3 after it.
    store.insert(event(30, 2, 6, 60, vec![tag("e", 10), tag("p", 9)]), None);
    store.insert(event(31, 3, 6, 120, vec![tag("e", 10), tag("p", 9)]), None);
    let query = Query {
        source: Source::Home,
        account: Some(id(1)),
        ..Default::default()
    };
    let top = InitialWindow {
        anchor: None,
        before: 0,
        after: 0,
    };
    engine.open_view("feed".into(), query, true, Some(top), false, 100_000);
    engine.views.get_mut("feed").expect("feed").history_horizon = Some(100);
    let revision = engine.store.revision();

    let (first, _) = render(&mut engine);
    assert_eq!(
        named(&first[0]),
        vec![(id(3), id(31))],
        "only 3 is in scope"
    );
    assert_eq!(
        render(&mut engine),
        (first.clone(), true),
        "unchanged scope reuses"
    );

    // History reaches back past 2's repost; nothing in the store changes.
    engine.views.get_mut("feed").expect("feed").history_horizon = Some(55);
    let (wider, reused) = render(&mut engine);
    assert!(!reused, "a new history bound never reuses the old names");
    assert_eq!(named(&wider[0]), vec![(id(3), id(31)), (id(2), id(30))]);
    assert_eq!(wider[0].reposts.len() - 1, 1, "3 and 1 other");
    assert_eq!(render(&mut engine), (wider, true));
    assert_eq!(
        engine.store.revision(),
        revision,
        "store unchanged throughout"
    );
}
