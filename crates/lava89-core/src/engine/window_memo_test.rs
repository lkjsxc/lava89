#![allow(clippy::expect_used)]
use super::*;
use crate::engine::{
    Engine,
    protocol::{Input, Source},
    wire,
};
use lava89_protocol::NostrEvent;
use std::cell::Cell;

thread_local! {
    pub(super) static REFERENCE: Cell<bool> = const {Cell::new(false)};
    /// Stored events a compact selection has looked at.
    pub(super) static WALKED: Cell<usize> = const {Cell::new(0)};
}
fn id(n: u64) -> String {
    format!("{n:064x}")
}
fn tag(k: &str, n: u64) -> Vec<String> {
    vec![k.into(), id(n)]
}
fn event(n: u64, author: u64, kind: u64, tags: Vec<Vec<String>>) -> NostrEvent {
    NostrEvent {
        id: id(n),
        pubkey: id(author),
        created_at: n / 2,
        kind,
        tags,
        content: if kind == 0 {
            r#"{"name":"updated"}"#.into()
        } else {
            format!("note {n}")
        },
        sig: "0".repeat(128),
    }
}
fn same(a: &Window, b: &Window) {
    assert_eq!(a.events, b.events);
    assert_eq!(a.held, b.held);
    // Compact selection stops counting where prefetch stops looking.
    let total = |w: &Window| w.total.min(w.end + candidates::LOOKAHEAD);
    assert_eq!(
        (total(a), a.end, a.quota, a.anchor_at, a.fresh),
        (total(b), b.end, b.quota, b.anchor_at, b.fresh)
    );
}
fn check(e: &Engine, sub: &str) {
    let v = &e.views[sub];
    let enabled = e.signed_out_global_filter;
    let oracle = reference(&e.store, &e.network, v, enabled, &e.private_lists);
    same(
        &oracle,
        &current(&e.store, &e.network, v, enabled, &e.private_lists),
    );
}
#[test]
fn compact_spans_match_decoded_order_and_slot_policy() {
    let mut e = Engine::new();
    e.open_view("s".into(), Query::default(), true, None, false, 100_000);
    for row in [
        event(1, 1, 3, vec![tag("p", 2), tag("p", 2)]),
        event(2, 1, 10000, vec![tag("p", 3)]),
        event(7, 4, 1, vec![]),
        event(14, 2, 1, vec![]),
        event(15, 1, 1, vec![tag("e", 14)]),
        event(16, 2, 30023, vec![]),
        event(17, 1, 6, vec![tag("e", 7)]),
        event(18, 2, 6, vec![tag("e", 14)]),
        event(19, 2, 6, vec![tag("e", 123)]),
        event(20, 3, 6, vec![tag("e", 7)]),
        event(21, 1, 1, vec![]),
        event(22, 2, 6, vec![tag("e", 124)]),
    ] {
        e.store.insert(row, None);
    }
    let v = e.views.get_mut("s").expect("view");
    for source in [Source::Home, Source::TheirHome, Source::Global] {
        v.query = Query {
            source,
            account: Some(id(1)),
            target: Some(id(1)),
            ..Default::default()
        };
        for horizon in [None, Some(7), Some(9), Some(12)] {
            v.history_horizon = horizon;
            for n in [0, 7, 14, 16, 18, 19, 21, 22, 999] {
                v.anchor = (n != 0).then(|| id(n));
                for (before, after, through) in [
                    (0, 0, false),
                    (2, 1, false),
                    (0, 1, true),
                    (800, 800, false),
                ] {
                    v.before = before;
                    v.after = after;
                    v.head_through = through.then(|| id(n));
                    let actual =
                        candidates::select(&e.store, v, true, &e.private_lists).expect("eligible");
                    same(
                        &actual,
                        &reference(&e.store, &e.network, v, true, &e.private_lists),
                    );
                }
            }
        }
    }
    v.anchor = None;
    v.head_through = None;
    v.query.filters.since = Some(7);
    v.query.filters.until = Some(7);
    v.history_horizon = None;
    for authors in [
        vec![],
        vec![id(2), id(2)],
        vec![id(2), "A".repeat(64)],
        vec!["bad".into()],
    ] {
        v.query.filters.authors = Some(authors);
        same(
            &build(&e.store, &e.network, v, true, &e.private_lists),
            &reference(&e.store, &e.network, v, true, &e.private_lists),
        );
    }
}

fn trace(legacy: bool) -> Vec<Vec<u8>> {
    REFERENCE.set(legacy);
    let mut e = Engine::new();
    let mut session = wire::Session::default();
    let mut frames = vec![];
    let mut capture = |e: &mut Engine, session: &mut wire::Session| {
        let core = e.drain();
        let wire = core
            .iter()
            .cloned()
            .flat_map(|out| session.output(out, e))
            .collect::<Vec<_>>();
        frames.push(serde_json::to_vec(&(core, wire)).expect("frames"));
        for (sub, v) in &e.views {
            check(e, sub);
            frames.push(serde_json::to_vec(&v.rows).expect("rows"));
        }
    };
    for (sub, source, account) in [
        ("home", "home", 1),
        ("peer", "home", 3),
        ("global", "global", 1),
        ("profile", "profile", 1),
        ("notices", "notifications", 1),
        ("their", "their-home", 3),
        ("visitor", "global", 0),
    ] {
        let q = wire::queries::Query {
            source: source.into(),
            account: (account != 0).then(|| id(account)),
            pubkey: matches!(source, "profile" | "their-home").then(|| id(1)),
            ..Default::default()
        };
        let input = wire::Input::Open {
            sub: sub.into(),
            query: Box::new(q),
            visible: None,
            window: None,
            reference_viewport: false,
        };
        for input in session.input(input, &e).expect("open") {
            e.input(input, 100_000);
        }
        capture(&mut e, &mut session);
    }
    for row in [
        event(4, 1, 3, vec![tag("p", 2)]),
        event(11, 2, 1, vec![]),
        event(12, 1, 1, vec![tag("q", 20)]),
        event(13, 4, 1, vec![tag("e", 11), tag("p", 1)]),
        event(14, 1, 6, vec![tag("e", 20)]),
        event(19, 3, 7, vec![tag("e", 12), tag("p", 1)]),
        event(20, 4, 1, vec![]),
        event(21, 4, 0, vec![]),
        event(22, 1, 10000, vec![tag("p", 2)]),
        event(24, 1, 3, vec![tag("p", 4)]),
        event(26, 1, 10000, vec![]),
        event(28, 4, 5, vec![tag("e", 20)]),
        event(30, 1, 30023, vec![]),
        event(32, 1, 30023, vec![]),
        event(34, 1, 1, vec![vec!["expiration".into(), "101".into()]]),
    ] {
        e.insert_verified(row, None);
        for sub in e.views.keys().cloned().collect::<Vec<_>>() {
            check(&e, &sub);
            e.render(&sub, false);
        }
        capture(&mut e, &mut session);
    }
    for input in [
        Input::Window {
            sub: "home".into(),
            anchor: Some(id(12)),
            before: 0,
            after: 1,
        },
        Input::FollowHead {
            sub: "home".into(),
            through: id(11),
            after: 0,
        },
        Input::GlobalPolicy { enabled: false },
        Input::WindowAtTime {
            sub: "global".into(),
            at: 7_000,
            before: 2,
            after: 1,
        },
        Input::Close { sub: "peer".into() },
    ] {
        e.input(input, 102_000);
        capture(&mut e, &mut session);
    }
    REFERENCE.set(false);
    frames
}
#[test]
fn core_and_wire_frames_match_after_every_change() {
    let expected = trace(true);
    let actual = trace(false);
    assert_eq!(actual.len(), expected.len());
    for (i, (a, b)) in actual.iter().zip(expected).enumerate() {
        assert_eq!(*a, b, "frame {i}");
    }
}

#[path = "window_decoded_test.rs"]
mod decoded;
#[path = "window_proof_test.rs"]
mod scoped;
#[path = "window_candidates_test.rs"]
mod walk;
