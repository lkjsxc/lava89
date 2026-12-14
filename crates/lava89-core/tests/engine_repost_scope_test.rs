//! The reposters named on a row come from the same view-scoped, mute-aware reposts that place it,
//! each with its exact signed act: feed scope, kind policy, viewer and owner mutes, deletion, ties, backfill.
#![allow(clippy::expect_used, clippy::unwrap_used)]
mod engine_review_support;
mod repost_scope_support;
use repost_scope_support::*;
use serde_json::json;

#[test]
fn an_unfollowed_newer_repost_and_an_excluded_kind_never_take_the_name() {
    let followed_note = sign(2, 27, 1, &[]);
    let (mut e, note) = fixture(&[&followed_note]);
    let by_a = repost(2, 25, 6, &note);
    let stranger = repost(9, 30, 6, &note);
    let generic = repost(3, 40, 16, &note);
    ingest(&mut e, &[&by_a, &stranger, &generic]);
    for (list, others, at) in both(&mut e, &note) {
        assert_eq!((list, others, at), (one(&by_a), 0, 25_000));
    }
    let out = home(&mut e, false);
    let rows = out.iter().rev().find(|o| o["t"] == "rows").unwrap()["rows"]
        .as_array()
        .unwrap()
        .clone();
    let keys: Vec<_> = rows
        .iter()
        .map(|r| r["key"].as_str().unwrap_or(""))
        .collect();
    let (f, n) = (
        keys.iter().position(|k| *k == followed_note.id),
        keys.iter().position(|k| *k == note.id),
    );
    assert!(
        f < n,
        "the followed repost at 25 places the note under the note at 27: {keys:?}"
    );
}

#[test]
fn viewer_person_and_event_mutes_fall_back_to_the_next_reposter_and_unmute_restores() {
    let (mut e, note) = fixture(&[]);
    let by_a = repost(2, 25, 6, &note);
    let by_b = repost(3, 30, 6, &note);
    ingest(&mut e, &[&by_a, &by_b]);
    assert_eq!(both(&mut e, &note)[0].0, [one(&by_b), one(&by_a)].concat());
    for (at, tag) in [
        (6, ["p", by_b.pubkey.as_str()]),
        (7, ["e", by_b.id.as_str()]),
    ] {
        ingest(&mut e, &[&sign(1, at, 10000, &[&tag])]);
        for (list, others, time) in both(&mut e, &note) {
            assert_eq!((list, others, time), (one(&by_a), 0, 25_000), "{tag:?}");
        }
        let covered = find(&home(&mut e, false), &by_b.id).expect("covered slot");
        assert!(
            covered["hidden"]["reason"]
                .as_str()
                .unwrap()
                .starts_with("muted-"),
            "{covered}"
        );
    }
    ingest(&mut e, &[&sign(1, 8, 10000, &[])]);
    assert_eq!(both(&mut e, &note)[1].0, [one(&by_b), one(&by_a)].concat());
}

#[test]
fn an_owner_muted_act_is_never_serialized_for_the_same_actor() {
    let (mut e, note) = fixture(&[]);
    let older = repost(2, 20, 6, &note);
    let newer = repost(2, 30, 6, &note);
    let owner_follows = sign(5, 5, 3, &[&["p", &pk(2)]]);
    let owner_mutes = sign(5, 6, 10000, &[&["e", &newer.id]]);
    ingest(&mut e, &[&older, &newer, &owner_follows, &owner_mutes]);
    let query = json!({"source":"their-home","pubkey":pk(5),"account":pk(1)});
    for pivot in [false, true] {
        let out = open(&mut e, query.clone(), pivot);
        let (list, others, at) = named(&find(&out, &note.id).expect("row"));
        assert_eq!(
            (list, others, at),
            (one(&older), 0, 20_000),
            "pivot {pivot}"
        );
    }
}

#[test]
fn deletion_ties_and_backfill_keep_a_deterministic_latest_first_order() {
    let (mut e, note) = fixture(&[]);
    let first = repost(2, 20, 6, &note);
    let latest = repost(2, 30, 6, &note);
    ingest(&mut e, &[&latest]);
    // Older evidence that arrives later never displaces a newer representative.
    let backfill_b = repost(3, 15, 6, &note);
    ingest(&mut e, &[&first, &backfill_b]);
    assert_eq!(
        both(&mut e, &note)[0].0,
        [one(&latest), one(&backfill_b)].concat()
    );
    ingest(&mut e, &[&sign(2, 31, 5, &[&["e", &latest.id]])]);
    for (list, others, at) in both(&mut e, &note) {
        assert_eq!(
            (list, others, at),
            ([one(&first), one(&backfill_b)].concat(), 0, 20_000)
        );
    }
    // Equal times across actors: the higher event id comes first, whatever the arrival order.
    let (mut tie, note) = fixture(&[]);
    let (x, y) = (repost(2, 25, 6, &note), repost(3, 25, 6, &note));
    ingest(&mut tie, &[&y, &x]);
    let (hi, lo) = if x.id > y.id { (&x, &y) } else { (&y, &x) };
    for (list, _, _) in both(&mut tie, &note) {
        assert_eq!(list, [one(hi), one(lo)].concat());
    }
}
