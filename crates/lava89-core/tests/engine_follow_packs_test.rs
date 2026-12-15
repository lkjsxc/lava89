#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The `follow-packs` source and the one-edit `follow.many` action.
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
use common::{event, key, tag};
use engine_review_support::{accept, output};
use lava89_core::engine::{Engine, query, wire};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

fn pk(n: u8) -> String {
    key(n).public_key()
}
fn pack(author: u8, d: &str, title: &str, members: &[u8], at: u64) -> NostrEvent {
    let mut tags = vec![tag(&["d", d]), tag(&["title", title])];
    tags.extend(members.iter().map(|m| tag(&["p", &pk(*m)])));
    event(author, 39089, tags, "", at)
}
fn follows(e: &mut Engine, account: u8, people: &[u8], at: u64) {
    let tags = people.iter().map(|p| tag(&["p", &pk(*p)])).collect();
    e.store.insert(event(account, 3, tags, "{}", at), None);
}
fn open(e: &mut Engine, query: Value) -> Vec<Value> {
    let mut s = wire::Session::default();
    accept(
        &mut s,
        e,
        json!({"t":"open","sub":"f","query":query}),
        1_000,
    );
    accept(
        &mut s,
        e,
        json!({"t":"window","sub":"f","anchor":"top","before":0,"after":800}),
        1_000,
    );
    let mut rows = vec![];
    for step in 0..20 {
        e.tick(1_001 + step);
        for out in output(&mut s, e) {
            if out["t"] == "rows" {
                rows = out["rows"].as_array().cloned().unwrap_or_default();
            }
        }
    }
    rows
}
fn titles(rows: &[Value]) -> Vec<&str> {
    rows.iter().map(|r| r["title"].as_str().unwrap()).collect()
}

#[test]
fn scopes_list_the_newest_revision_without_muted_or_empty_packs() {
    let mut e = Engine::new();
    follows(&mut e, 1, &[2, 5], 10);
    e.store
        .insert(pack(2, "a", "Old title", &[3, 4], 100), None);
    e.store
        .insert(pack(2, "a", "Artists", &[3, 4, 1], 120), None);
    e.store.insert(pack(3, "b", "Strangers", &[4], 130), None);
    e.store.insert(pack(5, "c", "Muted", &[4], 140), None);
    e.store.insert(pack(2, "d", "Nobody", &[], 150), None);
    e.store
        .insert(event(1, 10000, vec![tag(&["p", &pk(5)])], "", 10), None);
    let me = pk(1);
    let global = open(&mut e, json!({"source":"follow-packs","account":me}));
    assert_eq!(titles(&global), vec!["Strangers", "Artists"]);
    let following = open(
        &mut e,
        json!({"source":"follow-packs","account":me,"show":"following"}),
    );
    assert_eq!(titles(&following), vec!["Artists"]);
    let row = &following[0];
    assert_eq!(row["kind"], "followPack");
    assert_eq!(row["address"], format!("39089:{}:a", pk(2)));
    assert_eq!(row["members"], 3);
    assert_eq!(row["followed"], 0);
    assert_eq!(row["sample"].as_array().unwrap().len(), 3);
    assert!(row["naddr"].as_str().unwrap().starts_with("naddr1"));
    // Signed out, `following` has nobody to ask about.
    assert!(open(&mut e, json!({"source":"follow-packs","show":"following"})).is_empty());
}

#[test]
fn a_deleted_pack_leaves_and_a_selected_pack_comes_alone() {
    let mut e = Engine::new();
    e.store.insert(pack(2, "a", "Keep", &[3], 100), None);
    e.store.insert(pack(2, "gone", "Gone", &[3], 110), None);
    let address = format!("39089:{}:gone", pk(2));
    e.store
        .insert(event(2, 5, vec![tag(&["a", &address])], "", 120), None);
    assert_eq!(
        titles(&open(&mut e, json!({"source":"follow-packs"}))),
        vec!["Keep"]
    );
    let keep = format!("39089:{}:a", pk(2));
    let one = open(&mut e, json!({"source":"follow-packs","tag":keep}));
    assert_eq!(titles(&one), vec!["Keep"]);
    assert!(open(&mut e, json!({"source":"follow-packs","tag":address})).is_empty());
    // An address of another kind selects nothing, not every pack.
    let other = format!("30000:{}:a", pk(2));
    assert!(open(&mut e, json!({"source":"follow-packs","tag":other})).is_empty());
    let q: wire::queries::Query =
        serde_json::from_value(json!({"source":"follow-packs","tag":other})).unwrap();
    let f = query::filter(&e.store, &q.convert().unwrap());
    assert_eq!(f.authors, Some(vec![]));
}

#[test]
fn members_are_distinct_valid_keys_and_text_is_plain() {
    let mut e = Engine::new();
    let tags = vec![
        tag(&["d", "x"]),
        tag(&["description", "line one\n\tline\u{7}two"]),
        tag(&["image", "javascript:alert(1)"]),
        tag(&["p", &pk(3)]),
        tag(&["p", &pk(3)]),
        tag(&["p", "not-a-key"]),
        tag(&["p", &pk(4).to_uppercase()]),
        tag(&["p", &pk(4)]),
    ];
    e.store.insert(event(2, 39089, tags, "", 100), None);
    follows(&mut e, 1, &[4], 10);
    let rows = open(&mut e, json!({"source":"follow-packs","account":pk(1)}));
    let row = &rows[0];
    assert_eq!(row["title"], "x", "the d tag names an untitled pack");
    assert_eq!(row["description"], "line one line two");
    assert!(row.get("image").is_none());
    assert_eq!(row["members"], 2);
    assert_eq!(row["followed"], 1);
    let address = format!("39089:{}:x", pk(2));
    let people = open(
        &mut e,
        json!({"source":"list","tag":address,"account":pk(1)}),
    );
    let keys: Vec<_> = people.iter().map(|r| r["key"].as_str().unwrap()).collect();
    assert_eq!(keys, vec![pk(3), pk(4)]);
    assert_eq!(people[1]["followed"], true);
}

#[test]
fn following_scope_asks_relays_for_follows_packs_only() {
    let mut e = Engine::new();
    follows(&mut e, 1, &[1, 2, 5], 10);
    let q: wire::queries::Query =
        serde_json::from_value(json!({"source":"follow-packs","account":pk(1),"show":"following"}))
            .unwrap();
    let f = query::filter(&e.store, &q.convert().unwrap());
    assert_eq!(f.kinds, Some(vec![39089]));
    assert_eq!(f.authors, Some(vec![pk(2), pk(5)]));
}

#[test]
fn any_d_match_never_replaces_the_canonical_first_d_in_members_or_card() {
    let mut e = Engine::new();
    let a = format!("39089:{}:a", pk(2));
    let b = format!("39089:{}:b", pk(2));
    let original = pack(2, "a", "Original", &[3], 100);
    e.store.insert(original.clone(), None);
    e.store.insert(
        event(
            2,
            39089,
            vec![tag(&["d", "b"]), tag(&["d", "a"]), tag(&["p", &pk(4)])],
            "",
            101,
        ),
        None,
    );
    let list = json!({"source":"list","tag":a,"account":pk(1)});
    let detail = json!({"source":"follow-packs","tag":a,"account":pk(1)});
    let card = &open(&mut e, detail.clone())[0];
    assert_eq!(card["key"], original.id);
    assert_eq!(card["membership"]["account"], pk(1));
    assert_eq!(card["membership"]["people"][0]["key"], pk(3));
    assert_eq!(open(&mut e, list.clone())[0]["key"], pk(3));
    assert_eq!(
        open(&mut e, json!({"source":"list","tag":b}))[0]["key"],
        pk(4)
    );
    e.store
        .insert(event(1, 10000, vec![tag(&["p", &pk(2)])], "", 104), None);
    assert!(open(&mut e, list.clone()).is_empty());
    assert!(open(&mut e, detail.clone()).is_empty());
    e.store.insert(event(1, 10000, vec![], "", 105), None);
    e.store
        .insert(event(2, 5, vec![tag(&["a", &a])], "", 110), None);
    assert!(open(&mut e, list).is_empty());
    assert!(open(&mut e, detail).is_empty());
}

#[test]
fn member_mutes_include_private_entries_for_this_reader_only() {
    let mut e = Engine::new();
    let mute = event(1, 10000, vec![tag(&["p", &pk(3)])], "opaque", 100);
    e.private_lists
        .insert(mute.id.clone(), vec![tag(&["p", &pk(4)])]);
    e.store.insert(mute, None);
    e.store
        .insert(pack(2, "a", "Pack", &[1, 3, 4, 5], 100), None);
    let a = format!("39089:{}:a", pk(2));
    let list = open(&mut e, json!({"source":"list","tag":a,"account":pk(1)}));
    let card = &open(
        &mut e,
        json!({"source":"follow-packs","tag":a,"account":pk(1)}),
    )[0];
    assert_eq!(json!(list), card["membership"]["people"]);
    assert_eq!(list[0]["self"], true);
    for row in &list[1..3] {
        assert_eq!(row["author"]["muted"], true);
    }
    assert!(list[3]["author"].get("muted").is_none());
    let other = open(&mut e, json!({"source":"list","tag":a,"account":pk(5)}));
    assert!(other.iter().all(|r| r["author"].get("muted").is_none()));
}
