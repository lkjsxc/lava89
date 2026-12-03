#![allow(clippy::expect_used)]
mod engine_read_union_support;
use engine_read_union_support::*;
use lava89_core::{
    engine::protocol::{Query, Source},
    store::Store,
};
use lava89_protocol::NostrFilter;
use serde_json::json;

fn lookup(name: &str, id: &str) -> Want {
    (
        name.to_owned(),
        NostrFilter {
            kinds: Some(vec![1]),
            ids: Some(vec![id.to_owned()]),
            limit: Some(1),
            ..Default::default()
        },
        Query::default(),
    )
}

fn profile(name: &str, author: &str) -> Want {
    (
        name.to_owned(),
        NostrFilter {
            authors: Some(vec![author.into()]),
            kinds: Some(vec![0]),
            limit: Some(1),
            ..Default::default()
        },
        Query {
            source: Source::Profile,
            target: Some(author.into()),
            ..Default::default()
        },
    )
}

#[test]
fn silent_first_attempt_yields_once_and_replays_for_both_remaining_owners() {
    let note = event(1, 20, 1, vec![]);
    let store = Store::new(10);
    let old = [lookup("left", &note.id), lookup("right", &note.id)];
    let mut n = setup(1, 1);
    let initial = acquire(&mut n, old.to_vec(), &store);
    assert_eq!(initial.len(), 1);
    let wire = &initial[0][1];
    let mut wants = old.to_vec();
    wants.push(profile("focus", &note.pubkey));
    n.focused_sub = Some("focus".into());
    n.plan(wants, &store, NOW + 1000);
    n.tick(NOW + 1500);
    assert!(frames(&mut n).is_empty(), "first response grace");
    n.tick(NOW + 1501);
    let replacement = frames(&mut n);
    assert_eq!(replacement.len(), 2);
    assert_eq!(replacement[0], json!(["CLOSE", wire]));
    assert_eq!(replacement[1][2]["kinds"], json!([0]));
    n.message(R, &json!(["EOSE", wire]).to_string(), NOW + 1510);
    assert!(!n.page_finished(&old[0].1));
    n.message(
        R,
        &json!(["EOSE", replacement[1][1]]).to_string(),
        NOW + 1520,
    );
    n.tick(NOW + 1601);
    let replay = frames(&mut n)
        .into_iter()
        .find(|f| f[0] == "REQ")
        .expect("resumed read");
    assert_ne!(wire, &replay[1]);
    assert_eq!(replay[2], initial[0][2]);

    // A new focused header after another full grace period cannot bounce the
    // same unanswered page a second time. One of its owners can leave meanwhile.
    let other = event(2, 20, 1, vec![]).pubkey;
    n.focused_sub = Some("next".into());
    n.plan(
        vec![old[1].clone(), profile("next", &other)],
        &store,
        NOW + 3200,
    );
    assert!(frames(&mut n).is_empty());
    assert!(
        n.message(R, &json!(["EVENT", wire, note]).to_string(), NOW + 3210)
            .is_none()
    );
    assert!(
        n.message(
            R,
            &json!(["EVENT", replay[1], note]).to_string(),
            NOW + 3211
        )
        .is_some()
    );
    n.message(R, &json!(["EOSE", replay[1]]).to_string(), NOW + 3212);
    assert!(n.page_finished(&old[1].1));
    n.tick(NOW + 3260);
    assert!(
        frames(&mut n)
            .iter()
            .any(|f| f[0] == "REQ" && f[2]["authors"] == json!([other]))
    );
}

#[test]
fn unverified_event_on_one_filter_protects_the_whole_expensive_envelope() {
    let a = event(1, 10, 1, vec![]);
    let b = event(2, 11, 1, vec![]);
    let mut n = setup(2, 1);
    let store = Store::new(10);
    let mut wants = vec![lookup("left", &a.id), lookup("right", &b.id)];
    let sent = acquire(&mut n, wants.clone(), &store);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].as_array().expect("multi-filter").len(), 4);
    assert!(
        n.message(R, &json!(["EVENT", sent[0][1], b]).to_string(), NOW + 500)
            .is_some()
    );
    wants.push(profile("focus", &a.pubkey));
    n.focused_sub = Some("focus".into());
    n.plan(wants, &store, NOW + 2100);
    n.tick(NOW + 2200);
    assert!(
        frames(&mut n).is_empty(),
        "partial answer still owns its slot"
    );
}
