//! The effective selection scope names and places reposts everywhere: across a nonzero history
//! horizon (native and mixed, before and after reveal), for a muted wrapper another act targets,
//! and through private-cache replacement without any store change.
#![allow(clippy::expect_used, clippy::unwrap_used)]
mod engine_review_support;
mod repost_scope_support;
use repost_scope_support::*;
use std::collections::BTreeSet;

/// Opened late enough for a one-day preview horizon at `HORIZON` seconds.
const LATE: u64 = 200_000_000;
const HORIZON: u64 = LATE / 1000 - 86_400;

fn late_ingest(e: &mut Engine, events: &[&NostrEvent]) {
    for event in events {
        e.enqueue("cache".into(), (*event).clone());
    }
    e.tick(LATE);
}
fn late_open(e: &mut Engine, s: &mut Session, query: Value) -> Vec<Value> {
    accept(
        s,
        e,
        json!({"t":"open","sub":"s","query":query,"visible":true}),
        LATE,
    );
    output(s, e);
    let window = json!({"t":"window","sub":"s","anchor":"top","before":6,"after":6});
    accept(s, e, window, LATE);
    output(s, e)
}
fn reveal(e: &Engine, s: &mut Session, row: &Value) -> Value {
    let key = row["key"].as_str().unwrap();
    let out: Vec<Value> = s
        .note_reveal("r".into(), "s", key, true, e)
        .into_iter()
        .map(|o| serde_json::to_value(o).unwrap())
        .collect();
    find(&out, row["id"].as_str().unwrap()).expect("revealed row")
}

/// Viewer 1 follows 2 and 3. 3 reposted 20's old note before the horizon, 2 after it.
fn crossing(muted_author: bool) -> (Engine, NostrEvent, NostrEvent) {
    let mut e = Engine::new();
    let note = sign(20, HORIZON - 1000, 1, &[]);
    let follows = sign(1, 5, 3, &[&["p", &pk(2)], &["p", &pk(3)]]);
    let before = repost(3, HORIZON - 10, 6, &note);
    let after = repost(2, HORIZON + 10, 6, &note);
    let mutes = sign(
        1,
        6,
        10000,
        &[&["p", &pk(if muted_author { 20 } else { 9 })]],
    );
    late_ingest(&mut e, &[&note, &follows, &before, &after, &mutes]);
    (e, note, after)
}

#[test]
fn a_repost_before_the_history_horizon_is_never_named_native_or_mixed_or_revealed() {
    for notifications in [false, true] {
        let query = json!({"source":"home","account":pk(1),"notifications":notifications});
        let (mut e, note, after) = crossing(false);
        let out = late_open(&mut e, &mut Session::default(), query.clone());
        let row = find(&out, &note.id).expect("row");
        assert_eq!(
            named(&row),
            (one(&after), 0, after.created_at * 1000),
            "{query}"
        );

        let (mut e, note, after) = crossing(true);
        let mut s = Session::default();
        let row = find(&late_open(&mut e, &mut s, query.clone()), &note.id).expect("covered");
        assert!(row["hidden"].is_object(), "{row}");
        let revealed = reveal(&e, &mut s, &row);
        assert!(revealed["revealed"].is_object(), "{revealed}");
        assert_eq!(named(&revealed).0, one(&after), "{query}");
    }
}

#[test]
fn an_act_on_a_muted_profile_wrapper_never_lends_it_an_aggregate_or_its_time() {
    let (mut e, note) = fixture(&[]);
    let inner = sign(
        2,
        20,
        6,
        &[&["e", &note.id], &["p", &note.pubkey], &["t", "blocked"]],
    );
    let outer = sign(2, 30, 16, &[&["e", &inner.id], &["p", &pk(2)], &["k", "6"]]);
    let plain = repost(2, 25, 6, &note);
    let mutes = sign(1, 6, 10000, &[&["t", "blocked"]]);
    ingest(&mut e, &[&inner, &outer, &plain, &mutes]);
    let query = json!({"source":"profile","pubkey":pk(2),"account":pk(1)});
    let out = open(&mut e, query, false);
    let row = find(&out, &inner.id).expect("own covered slot");
    assert_eq!(row["hidden"]["reason"], json!("muted-hashtag"), "{row}");
    assert!(row.get("repostedBy").is_none(), "{row}");
    assert_eq!(row["key"], json!(inner.id));
    assert_eq!(row["at"], json!(20_000));
    assert!(find(&out, &outer.id).is_none());
    // The original stays an independent member, named by the unmuted repost only.
    let original = find(&out, &note.id).expect("original");
    assert_eq!(named(&original).0, one(&plain));
}

#[test]
fn private_cache_replacement_keeps_the_viewers_entries_without_any_store_change() {
    let (mut e, note) = fixture(&[]);
    let by_b = repost(3, 20, 6, &note);
    let by_a = repost(2, 30, 6, &note);
    let viewer_list = sign(1, 6, 10000, &[]);
    let other_list = sign(7, 6, 10000, &[]);
    ingest(&mut e, &[&by_b, &by_a, &viewer_list, &other_list]);
    let mut s = Session::default();
    let query = json!({"source":"home","account":pk(1)});
    accept(
        &mut s,
        &mut e,
        json!({"t":"open","sub":"s","query":query}),
        NOW,
    );
    output(&mut s, &mut e);
    accept(
        &mut s,
        &mut e,
        json!({"t":"window","sub":"s","anchor":"top","before":6,"after":6}),
        NOW,
    );
    output(&mut s, &mut e);
    let revision = e.store.revision();
    let entry = |id: &str| vec![vec!["e".to_owned(), id.to_owned()]];
    e.private_lists
        .insert(viewer_list.id.clone(), entry(&by_a.id));
    e.private_lists
        .insert(other_list.id.clone(), entry(&by_b.id));
    let mut snapshot = |e: &mut Engine, accounts: &[String]| {
        let accounts: BTreeSet<_> = accounts.iter().cloned().collect();
        let outs = e.retain_private_accounts(&accounts, NOW, true).unwrap();
        let mut out: Vec<Value> = s
            .private_cache_changed(e)
            .into_iter()
            .chain(outs.into_iter().flat_map(|o| s.output(o, e)))
            .map(|o| serde_json::to_value(o).unwrap())
            .collect();
        out.extend(output(&mut s, e));
        out
    };
    // Both accounts unlocked: only the viewer's own private entry applies to the viewer.
    let out = snapshot(&mut e, &[pk(1), pk(7)]);
    assert_eq!(
        named(&find(&out, &note.id).expect("row")),
        (one(&by_b), 0, 20_000)
    );
    // The other account locks: the viewer's entry survives, the other's is gone.
    let out = snapshot(&mut e, &[pk(1)]);
    assert_eq!(
        named(&find(&out, &note.id).expect("row")),
        (one(&by_b), 0, 20_000)
    );
    assert!(!e.private_lists.contains_key(&other_list.id));
    // The viewer locks too: the latest reposter names and places it again.
    let out = snapshot(&mut e, &[]);
    let row = find(&out, &note.id).expect("row");
    assert_eq!(named(&row), ([one(&by_a), one(&by_b)].concat(), 0, 30_000));
    assert_eq!(e.store.revision(), revision, "private-only transitions");
}
