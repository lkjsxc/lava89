//! The reposters named on a row come from the same view-scoped, mute-aware reposts that place it,
//! each with its exact signed act: feed scope, kind policy, viewer and owner mutes, deletion, ties, backfill.
#![allow(clippy::expect_used, clippy::unwrap_used)]
mod engine_review_support;
use engine_review_support::{accept, output};
use lava89_core::engine::{Engine, wire::Session};
use lava89_protocol::{
    EventTemplate, NostrEvent, SecretKeyBytes, finalize_event, parse_secret_key_hex,
    public_key_from_secret,
};
use serde_json::{Value, json};

const NOW: u64 = 40_000;
/// (actor, act id, act time) per named reposter.
type Named = Vec<(String, String, u64)>;
/// Named reposters, `others` and the aggregate time.
type Attribution = (Named, u64, u64);
fn key(n: u8) -> SecretKeyBytes {
    parse_secret_key_hex(&format!("{n:02x}").repeat(32)).unwrap()
}
fn pk(n: u8) -> String {
    public_key_from_secret(&key(n)).unwrap()
}
fn sign(n: u8, at: u64, kind: u64, tags: &[&[&str]]) -> NostrEvent {
    let tags = tags
        .iter()
        .map(|t| t.iter().map(|v| v.to_string()).collect())
        .collect();
    let template = EventTemplate {
        pubkey: None,
        created_at: at,
        kind,
        content: String::new(),
        tags,
    };
    finalize_event(&template, &key(n)).unwrap()
}
fn repost(n: u8, at: u64, kind: u64, note: &NostrEvent) -> NostrEvent {
    sign(
        n,
        at,
        kind,
        &[&["e", &note.id], &["p", &note.pubkey], &["k", "1"]],
    )
}
fn ingest(e: &mut Engine, events: &[&NostrEvent]) {
    for event in events {
        e.enqueue("cache".into(), (*event).clone());
    }
    e.tick(NOW);
}
/// Viewer 1 follows 2 and 3; 20 wrote the old note and is not followed.
fn fixture(extra: &[&NostrEvent]) -> (Engine, NostrEvent) {
    let mut e = Engine::new();
    let note = sign(20, 10, 1, &[]);
    let follows = sign(1, 5, 3, &[&["p", &pk(2)], &["p", &pk(3)]]);
    ingest(&mut e, &[&note, &follows]);
    ingest(&mut e, extra);
    (e, note)
}
fn find(out: &[Value], id: &str) -> Option<Value> {
    fn walk(v: &Value, id: &str, hit: &mut Option<Value>) {
        match v {
            Value::Object(map) => {
                if map.get("id").and_then(Value::as_str) == Some(id) && map.contains_key("kind") {
                    *hit = Some(v.clone());
                }
                map.values().for_each(|v| walk(v, id, hit));
            }
            Value::Array(items) => items.iter().for_each(|v| walk(v, id, hit)),
            _ => {}
        }
    }
    let mut hit = None;
    out.iter().for_each(|v| walk(v, id, &mut hit));
    hit
}
/// Opens a fresh window on `query` at the top or at an absolute time and returns the drawn output.
fn open(e: &mut Engine, query: Value, pivot: bool) -> Vec<Value> {
    let mut s = Session::default();
    accept(&mut s, e, json!({"t":"open","sub":"s","query":query}), NOW);
    output(&mut s, e);
    let anchor = if pivot {
        json!({"at": NOW * 1000})
    } else {
        json!("top")
    };
    accept(
        &mut s,
        e,
        json!({"t":"window","sub":"s","anchor":anchor,"before":6,"after":6}),
        NOW,
    );
    output(&mut s, e)
}
fn home(e: &mut Engine, pivot: bool) -> Vec<Value> {
    open(e, json!({"source":"home","account":pk(1)}), pivot)
}
fn named(row: &Value) -> Attribution {
    let by = &row["repostedBy"];
    let actors = by["actors"].as_array().cloned().unwrap_or_default();
    let list = actors
        .iter()
        .enumerate()
        .map(|(i, a)| {
            let act = &by["acts"][i];
            (
                a["pubkey"].as_str().unwrap().into(),
                act["id"].as_str().unwrap().into(),
                act["at"].as_u64().unwrap(),
            )
        })
        .collect();
    (
        list,
        by["others"].as_u64().unwrap_or(0),
        by["at"].as_u64().unwrap_or(0),
    )
}
fn both(e: &mut Engine, note: &NostrEvent) -> Vec<Attribution> {
    [false, true]
        .map(|pivot| named(&find(&home(e, pivot), &note.id).expect("row")))
        .to_vec()
}
fn one(r: &NostrEvent) -> Named {
    vec![(r.pubkey.clone(), r.id.clone(), r.created_at * 1000)]
}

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
