//! Physical coalescing controls; every event is signed by a disposable fixture key.
#![allow(clippy::expect_used)]
mod engine_read_union_support;
use engine_read_union_support::*;
use lava89_core::{
    engine::{
        protocol::{Query, Source},
        query,
    },
    store::Store,
};
use lava89_protocol::{NostrEvent, matches_filter, parse_filter_value};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

fn tag(owner: &str, target: &str, store: &Store) -> Want {
    let q = Query {
        source: Source::Hashtag,
        target: Some(target.into()),
        ..Default::default()
    };
    (owner.into(), query::filter(store, &q), q)
}

fn note(at: u64, tags: &[&str]) -> NostrEvent {
    event(
        1,
        at,
        1,
        tags.iter().map(|t| vec!["t".into(), (*t).into()]).collect(),
    )
}

fn answer(
    n: &mut lava89_core::engine::network::Network,
    reqs: &[Value],
    notes: &[NostrEvent],
    at: u64,
) -> usize {
    let mut seen = BTreeSet::new();
    let mut repeat = 0;
    for req in reqs {
        let mut ids = BTreeMap::new();
        for filter in req.as_array().expect("REQ").iter().skip(2) {
            let f = parse_filter_value(filter).expect("filter");
            let mut matches: Vec<_> = notes.iter().filter(|e| matches_filter(e, &f)).collect();
            matches.sort_by_key(|e| std::cmp::Reverse((e.created_at, &e.id)));
            ids.extend(
                matches
                    .into_iter()
                    .take(f.limit.expect("quota") as usize)
                    .map(|e| (&e.id, e)),
            );
        }
        for (id, e) in ids {
            let frame = json!(["EVENT", req[1], e]).to_string();
            if !seen.insert(id) {
                repeat += frame.len();
            }
            assert!(n.message(R, &frame, at).is_some());
        }
        n.message(R, &json!(["EOSE", req[1]]).to_string(), at + 1);
    }
    repeat
}

#[test]
fn related_tags_keep_independent_quotas_and_release_only_the_last_owner() {
    let store = Store::new(100);
    let a = tag("1:tile", "alpha", &store);
    let equal = tag("2:tile", "alpha", &store);
    let b = tag("2:other", "beta", &store);
    let notes = [
        note(11, &["alpha"]),
        note(12, &["beta"]),
        note(13, &["alpha", "beta"]),
    ];
    let mut n = setup(8, 4);
    n.focused_sub = Some(a.0.clone());
    let reqs = acquire(&mut n, vec![a.clone(), equal.clone(), b.clone()], &store);
    assert_eq!(reqs.len(), 1);
    assert_eq!(reqs[0].as_array().expect("envelope").len(), 4);
    assert_eq!(answer(&mut n, &reqs, &notes, NOW + 500), 0);
    for want in [&a, &equal, &b] {
        assert_eq!(n.request_progress(&want.0), (1, 1));
        assert!(n.page_exhausted(&want.1));
    }
    n.plan(vec![equal.clone(), b.clone()], &store, NOW + 600);
    assert!(frames(&mut n).is_empty());
    assert_eq!(n.request_progress(&a.0), (0, 0));
    n.plan(vec![b.clone()], &store, NOW + 700);
    assert!(frames(&mut n).is_empty());
    assert!(!n.page_exhausted(&a.1));
    let orphan = json!(["EVENT", reqs[0][1], notes[0]]).to_string();
    assert!(n.message(R, &orphan, NOW + 710).is_none());
    let retained = json!(["EVENT", reqs[0][1], notes[1]]).to_string();
    assert!(n.message(R, &retained, NOW + 711).is_some());
    n.plan(vec![b], &store, NOW + 750);
    assert!(frames(&mut n).is_empty());
    n.plan(vec![], &store, NOW + 800);
    assert_eq!(frames(&mut n).iter().filter(|f| f[0] == "CLOSE").count(), 1);
    assert!(n.open_wires().is_empty());
    println!("related-tags: REQs=1 repeat_EVENT_bytes=0 wire_lifetime_ms=799 owners=3/3");
}

#[test]
fn rejoining_detached_selector_retires_old_wire_before_reopening() {
    let store = Store::new(100);
    let a = tag("1:tile", "alpha", &store);
    let b = tag("2:tile", "beta", &store);
    let mut n = setup(8, 4);
    n.focused_sub = Some(a.0.clone());
    let initial = acquire(&mut n, vec![a.clone(), b.clone()], &store);
    assert_eq!(initial.len(), 1);
    let notes = [note(11, &["alpha"]), note(12, &["beta"])];
    answer(&mut n, &initial, &notes, NOW + 500);
    n.plan(vec![b.clone()], &store, NOW + 600);
    assert!(frames(&mut n).is_empty());
    n.plan(vec![a.clone(), b.clone()], &store, NOW + 700);
    let changed = frames(&mut n);
    assert_eq!(changed[0], json!(["CLOSE", initial[0][1]]));
    let reopened: Vec<_> = changed.into_iter().filter(|f| f[0] == "REQ").collect();
    assert_eq!(reopened.len(), 1);
    assert_ne!(reopened[0][1], initial[0][1]);
    assert_eq!(n.request_progress(&a.0), (1, 0));
    assert_eq!(n.request_progress(&b.0), (1, 1));
    n.message(R, &json!(["EOSE", initial[0][1]]).to_string(), NOW + 710);
    assert_eq!(n.request_progress(&a.0), (1, 0));
    answer(&mut n, &reopened, &notes, NOW + 720);
    assert_eq!(n.request_progress(&a.0), (1, 1));
    assert_eq!(n.request_progress(&b.0), (1, 1));
    n.plan(vec![], &store, NOW + 800);
    assert_eq!(frames(&mut n).iter().filter(|f| f[0] == "CLOSE").count(), 1);
}

#[test]
fn widened_union_excludes_private_time_and_different_since_scopes() {
    let mut store = Store::new(100);
    let policy = event(8, 1, 10000, vec![]);
    store.insert(policy.clone(), None);
    let a = tag("1:tile", "alpha", &store);
    let mut b = tag("2:tile", "beta", &store);
    b.2.account = Some(policy.pubkey.clone());
    let private = [(policy.id, vec![vec!["p".into(), "f".repeat(64)]])]
        .into_iter()
        .collect();
    let mut n = setup(8, 4);
    n.plan_with_lists(vec![a.clone(), b.clone()], &store, &private, NOW);
    n.connected(R, NOW + 1);
    n.tick(NOW + 101);
    assert_eq!(frames(&mut n).iter().filter(|f| f[0] == "REQ").count(), 2);

    b.2.account = None;
    b.2.filters.since = Some(10);
    b.1 = query::filter(&store, &b.2);
    assert_eq!(
        acquire(&mut setup(8, 4), vec![a.clone(), b], &store).len(),
        2
    );

    let mut older = a.clone();
    older.0 = "~time-older:10000:list:1:tile".into();
    older.1.until = Some(10);
    let mut other = older.clone();
    other.0 = "~time-older:10000:list:2:tile".into();
    let reqs = acquire(&mut setup(8, 4), vec![a, older, other], &store);
    assert_eq!(reqs.len(), 3);
    assert!(reqs.iter().all(|r| r.as_array().expect("REQ").len() == 3));
}

#[test]
fn route_transition_retains_an_unfinished_follower_sibling() {
    let store = Store::new(100);
    let target_a = event(2, 1, 1, vec![]).pubkey;
    let target_b = event(3, 1, 1, vec![]).pubkey;
    let follower = |owner: &str, target: String| {
        let q = Query {
            source: Source::Followers,
            target: Some(target),
            ..Default::default()
        };
        (owner.to_owned(), query::filter(&store, &q), q)
    };
    let a = follower("tile-a", target_a);
    let b = follower("tile-b", target_b.clone());
    let mut n = setup(8, 4);
    let reqs = acquire(&mut n, vec![a, b.clone()], &store);
    assert_eq!(reqs.len(), 1);
    assert_eq!(reqs[0].as_array().expect("envelope").len(), 4);
    n.known.get_mut(R).expect("configured route").read = false;
    n.plan(vec![b.clone()], &store, NOW + 600);
    assert!(
        frames(&mut n).is_empty(),
        "still-wanted sibling retains its wire"
    );
    let response = event(4, 15, 3, vec![vec!["p".into(), target_b]]);
    assert!(
        n.message(
            R,
            &json!(["EVENT", reqs[0][1], response]).to_string(),
            NOW + 700
        )
        .is_some()
    );
    n.message(R, &json!(["EOSE", reqs[0][1]]).to_string(), NOW + 701);
    assert_eq!(n.request_progress(&b.0), (1, 1));
    assert_eq!(frames(&mut n).iter().filter(|f| f[0] == "CLOSE").count(), 1);
}
