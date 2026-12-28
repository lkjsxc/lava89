#![allow(clippy::expect_used)]
mod engine_read_union_support;
use engine_read_union_support::*;
use lava89_core::{
    engine::protocol::{Query, Source},
    store::Store,
};
use lava89_protocol::NostrFilter;
use serde_json::json;

fn live() -> Want {
    (
        "home".into(),
        NostrFilter {
            kinds: Some(vec![1, 6, 1068, 1111, 30023]),
            limit: Some(200),
            ..Default::default()
        },
        Query::default(),
    )
}
fn background() -> Want {
    (
        "~prefetch:retained".into(),
        NostrFilter {
            kinds: Some(vec![30030]),
            authors: Some(vec![event(1, 10, 30030, vec![]).pubkey]),
            limit: Some(1),
            ..Default::default()
        },
        Query::default(),
    )
}
fn head() -> Want {
    let note = event(2, 10, 1, vec![]);
    (
        "focus".into(),
        NostrFilter {
            ids: Some(vec![note.id]),
            kinds: Some(vec![1]),
            ..Default::default()
        },
        Query {
            source: Source::Thread,
            target: Some(note.pubkey),
            ..Default::default()
        },
    )
}

#[test]
fn retained_first_page_borrows_answered_slot_after_wait_without_rotating_completed_heads() {
    let mut n = setup(1, 1);
    let store = Store::new(10);
    let initial = acquire(&mut n, vec![live()], &store);
    let wire = &initial[0][1];
    n.message(R, &json!(["EOSE", wire]).to_string(), NOW + 500);
    let wants = vec![live(), background()];
    n.plan(wants.clone(), &store, NOW + 600);
    n.tick(NOW + 6599);
    assert!(frames(&mut n).is_empty(), "not yet owed");
    n.tick(NOW + 6600);
    let borrowed = frames(&mut n);
    assert_eq!(borrowed.len(), 2);
    assert_eq!(borrowed[0], json!(["CLOSE", wire]));
    assert_eq!(borrowed[1][2]["kinds"], json!([30030]));
    assert!(n.page_finished(&wants[0].1));
    n.message(R, &json!(["EOSE", borrowed[1][1]]).to_string(), NOW + 6610);
    assert!(n.page_finished(&wants[1].1));
    n.tick(NOW + 6700);
    let resume = frames(&mut n);
    assert!(
        resume
            .iter()
            .any(|f| f[0] == "REQ" && f[2]["kinds"] == json!([1, 6, 1068, 1111, 30023]))
    );
    n.message(
        R,
        &json!(["EOSE", resume.last().expect("resumption")[1]]).to_string(),
        NOW + 6710,
    );
    for offset in [7000, 10_000, 20_000] {
        n.plan(wants.clone(), &store, NOW + offset);
        n.tick(NOW + offset);
        assert!(
            frames(&mut n).is_empty(),
            "completed pages never earn another age grant"
        );
    }
}

#[test]
fn connected_age_does_not_accumulate_while_offline() {
    let mut n = setup(1, 1);
    let store = Store::new(0);
    let wants = vec![live(), background(), head()];
    n.plan(wants.clone(), &store, NOW);
    n.connected(R, NOW + 60_000);
    let req = frames(&mut n);
    assert_eq!(req.len(), 1);
    assert_eq!(req[0][2]["kinds"], json!([1, 6, 1068, 1111, 30023]));
}

fn focused_profile() -> Want {
    let author = event(2, 10, 0, vec![]).pubkey;
    (
        "focus".into(),
        NostrFilter {
            kinds: Some(vec![0]),
            authors: Some(vec![author.clone()]),
            limit: Some(1),
            ..Default::default()
        },
        Query {
            source: Source::Profile,
            target: Some(author),
            ..Default::default()
        },
    )
}

#[test]
fn age_grant_preserves_partial_evidence_but_has_a_bounded_quantum() {
    for partial in [false, true] {
        let mut n = setup(1, 1);
        let store = Store::new(10);
        let initial = acquire(&mut n, vec![live()], &store);
        n.message(R, &json!(["EOSE", initial[0][1]]).to_string(), NOW + 500);
        let mut wants = vec![live(), background()];
        n.plan(wants.clone(), &store, NOW + 600);
        n.tick(NOW + 6600);
        let grant = frames(&mut n);
        assert_eq!(grant[1][2]["kinds"], json!([30030]));
        if partial {
            assert!(
                n.message(
                    R,
                    &json!(["EVENT", grant[1][1], event(1, 10, 30030, vec![])]).to_string(),
                    NOW + 6650
                )
                .is_some()
            );
        }
        wants.push(focused_profile());
        n.focused_sub = Some("focus".into());
        n.plan(wants.clone(), &store, NOW + 6700);
        assert!(frames(&mut n).is_empty());
        let expiry = NOW + 6600 + if partial { 4000 } else { 1500 };
        n.tick(expiry - 1);
        assert!(
            frames(&mut n).is_empty(),
            "grant protects the current attempt"
        );
        n.tick(expiry);
        let replacement = frames(&mut n);
        assert_eq!(replacement[0], json!(["CLOSE", grant[1][1]]));
        assert_eq!(replacement[1][2]["kinds"], json!([0]));
        n.message(R, &json!(["EOSE", grant[1][1]]).to_string(), expiry + 1);
        assert!(
            !n.page_finished(&wants[1].1),
            "retired EOSE is not completion evidence"
        );
    }
}
