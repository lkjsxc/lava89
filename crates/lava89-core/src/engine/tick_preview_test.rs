#![allow(clippy::expect_used)]

use super::*;
use crate::engine::protocol::Source;
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};

#[test]
fn first_verified_preview_renders_before_the_next_batch() {
    let now = 1_800_000_000_000;
    let key = generate_secret_key();
    let sign = |text: &str| {
        finalize_event(
            &EventTemplate {
                pubkey: None,
                created_at: now / 1000,
                kind: 1,
                content: text.into(),
                tags: vec![],
            },
            &key,
        )
        .expect("signed note")
    };
    let first = sign("first preview note");
    let mut engine = Engine::new();
    engine.input(
        Input::Open {
            sub: "home".into(),
            query: Query {
                source: Source::Home,
                account: Some(first.pubkey.clone()),
                ..Default::default()
            },
        },
        now,
    );
    engine.tick(now + 75);
    assert!(engine.views["home"].rows.is_empty());
    engine.enqueue("cache".into(), first.clone());
    engine.tick(now + 100);
    assert_eq!(engine.views["home"].rows[0].id, first.id);
    assert_eq!(engine.last_flush, now + 75);

    engine.enqueue("cache".into(), sign("next preview note"));
    engine.tick(now + 125);
    assert_eq!(engine.views["home"].rows.len(), 1);
    engine.tick(now + 150);
    assert_eq!(engine.views["home"].rows.len(), 2);
}

#[test]
fn quiet_visitor_global_keeps_a_preview_around_its_latest_note() {
    let now = 1_800_000_000_000;
    let key = generate_secret_key();
    let sign = |created_at, text: &str| {
        finalize_event(
            &EventTemplate {
                pubkey: None,
                created_at,
                kind: 1,
                content: text.into(),
                tags: vec![],
            },
            &key,
        )
        .expect("signed note")
    };
    let old = sign(1_700_000_000, "old note from a quiet relay");
    let earlier = sign(old.created_at - 86_401, "older than the fallback window");
    let recent = sign(now / 1000 - 3, "new arrival");
    let open = |engine: &mut Engine, sub: &str, account, since| {
        engine.input(
            Input::Open {
                sub: sub.into(),
                query: Query {
                    source: Source::Global,
                    account,
                    filters: protocol::Filters {
                        since,
                        ..Default::default()
                    },
                    ..Default::default()
                },
            },
            now,
        );
    };
    let mut engine = Engine::new();
    open(&mut engine, "quiet", None, None);
    open(&mut engine, "signed-in", Some(old.pubkey.clone()), None);
    open(&mut engine, "period", None, Some(old.created_at + 1));
    assert!(engine.views["quiet"].rows.is_empty());

    engine.enqueue("wss://quiet.test/".into(), old.clone());
    engine.enqueue("wss://quiet.test/".into(), earlier);
    engine.tick(now + 75);
    assert_eq!(engine.views["quiet"].rows.len(), 1);
    assert_eq!(engine.views["quiet"].rows[0].id, old.id);
    assert!(engine.views["signed-in"].rows.is_empty());
    assert!(engine.views["period"].rows.is_empty());

    engine.enqueue("wss://quiet.test/".into(), recent.clone());
    engine.tick(now + 150);
    assert_eq!(engine.views["quiet"].rows[0].id, recent.id);
    assert_eq!(engine.views["quiet"].rows[1].id, old.id);
    open(&mut engine, "recent-first", None, None);
    assert_eq!(engine.views["recent-first"].rows.len(), 1);
    assert_eq!(engine.views["recent-first"].rows[0].id, recent.id);
}

#[test]
fn relay_answer_and_due_plan_draw_the_same_window_once() {
    let mut engine = Engine::new();
    let now = 1_800_000_000_000;
    engine.input(
        Input::Open {
            sub: "feed".into(),
            query: Query {
                source: Source::Global,
                ..Default::default()
            },
        },
        now,
    );
    engine.set_background(true);
    engine.tick(now);
    engine.drain();
    // A new note dirties the feed while EOSE asks for another read plan.
    engine.views.get_mut("feed").expect("open view").dirty = true;
    engine.network.profiles_changed = true;
    engine.tick(now + 3_000);
    let draws = engine
        .drain()
        .into_iter()
        .filter(|out| matches!(out, Output::Fresh { sub, .. } if sub == "feed"))
        .count();
    assert_eq!(draws, 1);
}

#[test]
fn concurrent_background_feeds_share_batches_without_starving_global() {
    let mut engine = Engine::new();
    let now = 1_800_000_000_000;
    for (sub, source) in [("global", Source::Global), ("home", Source::Home)] {
        engine.input(
            Input::Open {
                sub: sub.into(),
                query: Query {
                    source,
                    ..Default::default()
                },
            },
            now,
        );
    }
    engine.tick(now);
    engine.drain();
    engine.set_background(true);
    let draws = |engine: &mut Engine, at| {
        engine.tick(at);
        engine
            .drain()
            .into_iter()
            .filter_map(|out| match out {
                Output::Fresh { sub, .. } => Some(sub),
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    engine.network.profiles_changed = true;
    assert_eq!(draws(&mut engine, now + 1000), ["home"]);
    assert!(draws(&mut engine, now + 1004).is_empty());
    assert_eq!(draws(&mut engine, now + 1250), ["global"]);

    // A hidden view cannot escape on the pending turn.
    engine.network.profiles_changed = true;
    assert_eq!(draws(&mut engine, now + 2000), ["home"]);
    engine.views.get_mut("global").expect("open").visible = false;
    assert!(draws(&mut engine, now + 2250).is_empty());
    engine.views.get_mut("global").expect("open").visible = true;

    // A throttled timer can miss the intermediate turn.
    engine.network.profiles_changed = true;
    assert_eq!(draws(&mut engine, now + 3000), ["home"]);
    engine.network.profiles_changed = true;
    let mut both = draws(&mut engine, now + 4000);
    both.sort();
    assert_eq!(both, ["global", "home"]);

    engine.network.profiles_changed = true;
    assert_eq!(draws(&mut engine, now + 5000), ["home"]);
    engine.set_background(false);
    assert_eq!(draws(&mut engine, now + 5025), ["global"]);
}
