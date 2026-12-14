//! Every path that places a reposted note names it from the same scoped reposts: private mutes
//! in native selection (top, pivot, live decrypt and unmute), relay and mixed projected feeds,
//! reveals, Profile Posts covered wrappers, date bounds and same-actor ties.
#![allow(clippy::expect_used, clippy::unwrap_used)]
mod engine_review_support;
mod repost_scope_support;
use repost_scope_support::*;
use std::collections::BTreeSet;

const L: &str = "wss://l.test/";
const M: &str = "wss://m.test/";

/// A viewer mute list whose only entry is private (decrypted), never public.
fn private_mute(e: &mut Engine, at: u64, tag: [&str; 2]) {
    let list = sign(1, at, 10000, &[]);
    ingest(e, &[&list]);
    e.private_lists
        .insert(list.id, vec![vec![tag[0].into(), tag[1].into()]]);
}
fn covered(row: &Value) -> bool {
    row["hidden"]["reason"]
        .as_str()
        .is_some_and(|r| r.starts_with("muted-"))
}
fn keys(out: &[Value]) -> Vec<String> {
    out.iter().rev().find(|o| o["t"] == "rows").unwrap()["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["key"].as_str().unwrap_or("").to_owned())
        .collect()
}
fn wire(
    s: &mut Session,
    e: &Engine,
    outs: Vec<lava89_core::engine::protocol::Output>,
) -> Vec<Value> {
    outs.into_iter()
        .flat_map(|o| s.output(o, e))
        .map(|o| serde_json::to_value(o).unwrap())
        .collect()
}

#[test]
fn a_private_mute_of_the_sole_admission_leaves_only_its_covered_wrapper() {
    for tag in ["p", "e"] {
        let (mut e, note) = fixture(&[]);
        let by_a = repost(2, 30, 6, &note);
        ingest(&mut e, &[&by_a]);
        let value = if tag == "p" { &by_a.pubkey } else { &by_a.id };
        private_mute(&mut e, 6, [tag, value]);
        for pivot in [false, true] {
            let out = home(&mut e, pivot);
            assert!(find(&out, &note.id).is_none(), "{tag} pivot {pivot}");
            let wrapper = find(&out, &by_a.id).expect("covered wrapper");
            assert!(covered(&wrapper), "{tag} pivot {pivot}: {wrapper}");
        }
    }
}

#[test]
fn a_private_mute_keeps_the_older_admission_and_its_place_below_an_intervening_row() {
    let followed_note = sign(2, 25, 1, &[]);
    let (mut e, note) = fixture(&[&followed_note]);
    let by_b = repost(3, 20, 6, &note);
    let by_a = repost(2, 30, 6, &note);
    ingest(&mut e, &[&by_b, &by_a]);
    private_mute(&mut e, 6, ["e", &by_a.id]);
    for (list, others, at) in both(&mut e, &note) {
        assert_eq!((list, others, at), (one(&by_b), 0, 20_000));
    }
    let order = keys(&home(&mut e, false));
    let at = |id: &str| order.iter().position(|k| k == id);
    assert!(at(&followed_note.id) < at(&note.id), "{order:?}");
}

#[test]
fn decrypting_and_dropping_a_private_mute_re_places_and_re_names_the_live_window() {
    let (mut e, note) = fixture(&[]);
    let by_b = repost(3, 20, 6, &note);
    let by_a = repost(2, 30, 6, &note);
    ingest(&mut e, &[&by_b, &by_a]);
    let mut s = Session::default();
    accept(
        &mut s,
        &mut e,
        json!({"t":"open","sub":"s","query":{"source":"home","account":pk(1)}}),
        NOW,
    );
    output(&mut s, &mut e);
    accept(
        &mut s,
        &mut e,
        json!({"t":"window","sub":"s","anchor":"top","before":6,"after":6}),
        NOW,
    );
    let out = output(&mut s, &mut e);
    assert_eq!(
        named(&find(&out, &note.id).unwrap()).0,
        [one(&by_a), one(&by_b)].concat()
    );
    let accounts = BTreeSet::from([pk(1)]);
    // Decrypt: the private entry arrives without any store change.
    private_mute(&mut e, 6, ["e", &by_a.id]);
    let outs = e.retain_private_accounts(&accounts, NOW, true).unwrap();
    let out = wire(&mut s, &e, outs);
    let row = find(&out, &note.id).expect("re-rendered row");
    assert_eq!(named(&row), (one(&by_b), 0, 20_000));
    assert!(covered(&find(&out, &by_a.id).expect("covered wrapper")));
    // Signer loss drops the private entry: the latest reposter names and places it again.
    e.private_lists.clear();
    let outs = e.retain_private_accounts(&accounts, NOW, true).unwrap();
    let out = wire(&mut s, &e, outs);
    let row = find(&out, &note.id).expect("re-rendered row");
    assert_eq!(named(&row), ([one(&by_a), one(&by_b)].concat(), 0, 30_000));
    assert!(find(&out, &by_a.id).is_none());
}

#[test]
fn a_relay_feed_names_only_the_reposts_that_relay_served() {
    let mut e = Engine::new();
    let note = sign(20, 10, 1, &[]);
    let served = repost(2, 20, 6, &note);
    let elsewhere = repost(3, 30, 6, &note);
    let between = sign(4, 25, 1, &[]);
    for (event, relay) in [(&note, L), (&served, L), (&between, L), (&elsewhere, M)] {
        e.store.insert(event.clone(), Some(relay));
    }
    let out = open(&mut e, json!({"source":"relay","relay":L}), false);
    assert_eq!(
        named(&find(&out, &note.id).expect("row")),
        (one(&served), 0, 20_000)
    );
    let order = keys(&out);
    let at = |id: &str| order.iter().position(|k| k == id);
    assert!(at(&between.id) < at(&note.id), "{order:?}");
}

#[test]
fn a_mixed_home_feed_names_only_followed_reposters() {
    let (mut e, note) = fixture(&[]);
    let by_a = repost(2, 20, 6, &note);
    let stranger = repost(9, 30, 6, &note);
    let generic = repost(3, 35, 16, &note);
    ingest(&mut e, &[&by_a, &stranger, &generic]);
    let query = json!({"source":"home","account":pk(1),"notifications":true});
    let out = open(&mut e, query, false);
    assert_eq!(
        named(&find(&out, &note.id).expect("row")),
        (one(&by_a), 0, 20_000)
    );
}

#[test]
fn revealing_a_covered_relay_row_names_only_that_relays_reposts() {
    let mut e = Engine::new();
    let note = sign(20, 10, 1, &[]);
    let served = repost(2, 20, 6, &note);
    let elsewhere = repost(3, 30, 6, &note);
    let mutes = sign(1, 6, 10000, &[&["p", &pk(20)]]);
    for (event, relay) in [(&note, L), (&served, L), (&elsewhere, M), (&mutes, M)] {
        e.store.insert(event.clone(), Some(relay));
    }
    let mut s = Session::default();
    let query = json!({"source":"relay","relay":L,"account":pk(1)});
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
    let row = find(&output(&mut s, &mut e), &note.id).expect("covered row");
    assert!(covered(&row), "{row}");
    let key = row["key"].as_str().unwrap();
    let outs = s.note_reveal("r".into(), "s", key, true, &e);
    let out: Vec<Value> = outs
        .into_iter()
        .map(|o| serde_json::to_value(o).unwrap())
        .collect();
    let revealed = find(&out, &note.id).expect("revealed row");
    assert!(revealed["revealed"].is_object(), "{revealed}");
    assert_eq!(named(&revealed).0, one(&served));
}

#[test]
fn profile_posts_keep_muted_kind_6_and_16_wrappers_as_their_own_covered_rows() {
    let (mut e, note) = fixture(&[]);
    let other = sign(20, 11, 1, &[]);
    let quote_free = repost(2, 25, 6, &note);
    let generic = repost(2, 26, 16, &other);
    let shown = repost(2, 27, 6, &other);
    let mutes = sign(1, 6, 10000, &[&["e", &quote_free.id], &["e", &generic.id]]);
    ingest(&mut e, &[&other, &quote_free, &generic, &shown, &mutes]);
    let query = json!({"source":"profile","pubkey":pk(2),"account":pk(1)});
    let out = open(&mut e, query, false);
    for wrapper in [&quote_free, &generic] {
        let row = find(&out, &wrapper.id).expect("covered wrapper row");
        assert!(covered(&row), "{row}");
        assert!(row.get("repostedBy").is_none(), "{row}");
        assert_eq!(row["key"], json!(wrapper.id));
        assert_eq!(row["at"], json!(wrapper.created_at * 1000));
    }
    // The unmuted repost still stands for its original, named by that exact act.
    let row = find(&out, &other.id).expect("reposted original");
    assert_eq!(named(&row).0, one(&shown));
}

#[test]
fn date_bounds_and_same_actor_ties_pick_one_exact_representative() {
    let (mut e, note) = fixture(&[]);
    let older = repost(2, 20, 6, &note);
    let newer = repost(2, 30, 6, &note);
    let other = repost(3, 28, 6, &note);
    ingest(&mut e, &[&older, &newer, &other]);
    let bounded = json!({"source":"home","account":pk(1),"until":25_000});
    for pivot in [false, true] {
        let row = find(&open(&mut e, bounded.clone(), pivot), &note.id).expect("row");
        assert_eq!(named(&row), (one(&older), 0, 20_000), "pivot {pivot}");
    }
    // Equal times for one actor: the higher event id is the representative, in any order.
    let (mut tie, note) = fixture(&[]);
    let x = repost(2, 25, 6, &note);
    let y = sign(2, 25, 6, &[&["e", &note.id], &["k", "1"]]);
    ingest(&mut tie, &[&y, &x]);
    let hi = if x.id > y.id { &x } else { &y };
    for (list, _, _) in both(&mut tie, &note) {
        assert_eq!(list, one(hi));
    }
}
