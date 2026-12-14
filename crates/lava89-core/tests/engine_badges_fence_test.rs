#![allow(clippy::unwrap_used, clippy::expect_used)]
//! Deletions a Badges view finds by itself, against a relay that honours each
//! filter: every target form the store applies (a definition by id, a profile
//! list by its coordinate), and every award the rows and counts rest on, past
//! 120 awards and 64 badges.
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
#[path = "engine_badges_support/mod.rs"]
mod support;
use common::{event, tag};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};
use support::{address, award, definition, field, pk, profile, relay_rows};

const HOLDER: u8 = 1;
const READER: u8 = 2;
const ISSUER: u8 = 4;
const SPOOFER: u8 = 6;
/// Recipients 10..=130: 121 distinct people.
const MANY: std::ops::RangeInclusive<u8> = 10..=130;

fn holder_view() -> Value {
    json!({"source":"badges","pubkey":pk(HOLDER),"account":pk(READER)})
}
fn delete(by: u8, kind: &str, target: &str, at: u64) -> NostrEvent {
    event(by, 5, vec![tag(&[kind, target])], "", at)
}
fn row<'a>(rows: &'a [Value], address: &str) -> &'a Value {
    rows.iter()
        .find(|r| r["address"] == address)
        .expect(address)
}

#[test]
fn a_definition_deleted_by_id_and_a_legacy_list_deleted_by_address_are_found() {
    let (a, b) = (address(ISSUER, "a"), address(ISSUER, "b"));
    let (award_a, award_b) = (
        award(ISSUER, &a, &[HOLDER], 10),
        award(ISSUER, &b, &[HOLDER], 11),
    );
    let def_a = definition(ISSUER, "a", "A", 5);
    // The newer legacy list pins a; the older current one pins b.
    let legacy = profile(HOLDER, 30008, &[(&a, &award_a.id)], 20);
    let current = profile(HOLDER, 10008, &[(&b, &award_b.id)], 15);
    let base = vec![
        award_a,
        award_b.clone(),
        def_a.clone(),
        definition(ISSUER, "b", "B", 5),
        legacy,
        current,
    ];
    let rows = relay_rows(holder_view(), &[], &base, false);
    assert_eq!(field(&rows, "address"), vec![a.as_str(), b.as_str()]);
    assert_eq!(
        (
            row(&rows, &a)["pinned"].clone(),
            row(&rows, &a)["defined"].clone()
        ),
        (json!(0), json!(true))
    );
    let legacy_at = format!("30008:{}:profile_badges", pk(HOLDER));
    // Someone else's deletions, served by a careless relay, change nothing.
    let mut spoofed = base.clone();
    spoofed.extend([
        delete(SPOOFER, "e", &def_a.id, 30),
        delete(SPOOFER, "a", &legacy_at, 31),
    ]);
    assert_eq!(relay_rows(holder_view(), &[], &spoofed, true), rows);
    // The issuer retires a's definition by id; the holder deletes the legacy list.
    let mut deleting = base;
    deleting.extend([
        delete(ISSUER, "e", &def_a.id, 30),
        delete(HOLDER, "a", &legacy_at, 31),
    ]);
    let rows = relay_rows(holder_view(), &[], &deleting, false);
    assert_eq!(field(&rows, "address"), vec![b.as_str(), a.as_str()]);
    assert_eq!(row(&rows, &b)["pinned"], json!(0), "{rows:?}");
    // The award still stands without its definition.
    let a_row = row(&rows, &a);
    assert_eq!(
        (a_row["status"].clone(), a_row.get("defined")),
        (json!("verified"), None),
        "{a_row:?}"
    );
    assert!(a_row.get("pinned").is_none());
}

#[test]
fn a_list_deletion_retained_before_the_list_still_applies() {
    let a = address(ISSUER, "a");
    let award_a = award(ISSUER, &a, &[HOLDER], 10);
    let legacy_at = format!("30008:{}:profile_badges", pk(HOLDER));
    let stored = [
        delete(HOLDER, "a", &legacy_at, 31),
        profile(HOLDER, 30008, &[(&a, &award_a.id)], 20),
        award_a,
    ];
    let rows = relay_rows(holder_view(), &stored, &[], false);
    assert_eq!(field(&rows, "address"), vec![a.as_str()]);
    assert!(rows[0].get("pinned").is_none(), "{rows:?}");
}

/// One badge awarded to 121 people, one award each, newest last; and the
/// issuer's deletion of the oldest award.
fn many() -> (String, Vec<NostrEvent>, NostrEvent) {
    let a = address(ISSUER, "a");
    let mut held: Vec<NostrEvent> = MANY
        .map(|n| award(ISSUER, &a, &[n], 1000 + u64::from(n)))
        .collect();
    held.push(definition(ISSUER, "a", "A", 5));
    let gone = delete(ISSUER, "e", &held[0].id, 2000);
    (a, held, gone)
}

#[test]
fn a_badge_with_121_holders_drops_the_oldest_award_its_issuer_deleted() {
    let (a, mut held, gone) = many();
    let query = json!({"source":"badges","target":a,"account":pk(READER)});
    assert_eq!(
        relay_rows(query.clone(), &[], &held, false)[0]["holders"],
        121
    );
    held.push(gone);
    let rows = relay_rows(query, &[], &held, false);
    assert_eq!(rows[0]["holders"], 120);
    assert!(rows.iter().all(|r| r["person"]["pubkey"] != json!(pk(10))));
}

#[test]
fn recent_counts_drop_a_deleted_award_past_the_newest_120() {
    let (a, mut held, gone) = many();
    let query = json!({"source":"badges","account":pk(READER)});
    assert_eq!(
        row(&relay_rows(query.clone(), &[], &held, false), &a)["holders"],
        121
    );
    held.push(gone);
    assert_eq!(
        row(&relay_rows(query, &[], &held, false), &a)["holders"],
        120
    );
}

#[test]
fn following_fences_its_award_behind_newer_unrelated_ones() {
    let (a, b) = (address(ISSUER, "a"), address(ISSUER, "b"));
    let followed = award(ISSUER, &b, &[HOLDER], 900);
    let follows = event(READER, 3, vec![tag(&["p", &pk(HOLDER)])], "", 1);
    // 121 newer awards to people the reader does not follow, already retained.
    let mut stored: Vec<NostrEvent> = MANY
        .map(|n| award(ISSUER, &a, &[n], 1000 + u64::from(n)))
        .collect();
    stored.push(follows);
    let query = json!({"source":"badges","show":"following","account":pk(READER)});
    let held = vec![followed.clone()];
    assert_eq!(
        field(&relay_rows(query.clone(), &stored, &held, false), "address"),
        vec![b.as_str()]
    );
    let held = vec![followed.clone(), delete(ISSUER, "e", &followed.id, 2000)];
    assert!(relay_rows(query, &stored, &held, false).is_empty());
}

#[test]
fn a_holder_with_a_list_and_120_badges_fences_each_award() {
    let addresses: Vec<String> = (0..120)
        .map(|i| address(ISSUER, &format!("b{i:03}")))
        .collect();
    let mut held: Vec<NostrEvent> = addresses
        .iter()
        .enumerate()
        .map(|(i, a)| award(ISSUER, a, &[HOLDER], 1000 + i as u64))
        .collect();
    let newest = held[119].clone();
    held.push(profile(
        HOLDER,
        10008,
        &[(&addresses[119], &newest.id)],
        5000,
    ));
    let rows = relay_rows(holder_view(), &[], &held, false);
    assert_eq!(rows.len(), 120);
    held.push(delete(ISSUER, "e", &held[0].id, 6000));
    let rows = relay_rows(holder_view(), &[], &held, false);
    assert_eq!(rows.len(), 119);
    assert!(rows.iter().all(|r| r["address"] != json!(addresses[0])));
}

#[test]
fn a_holder_with_70_badges_fences_each_definition() {
    let mut held = vec![];
    for i in 0..70u64 {
        let d = format!("d{i:02}");
        held.push(award(ISSUER, &address(ISSUER, &d), &[HOLDER], 100 + i));
        held.push(definition(ISSUER, &d, &d, 1));
    }
    let all = relay_rows(holder_view(), &[], &held, false);
    assert!(all.iter().all(|r| r["defined"] == true), "{all:?}");
    // The two badges shown last: one retired by coordinate, one by id.
    held.push(delete(ISSUER, "a", &address(ISSUER, "d00"), 500));
    held.push(delete(ISSUER, "e", &held[3].id, 501));
    let rows = relay_rows(holder_view(), &[], &held, false);
    assert_eq!(rows.len(), 70);
    for d in ["d00", "d01"] {
        assert!(
            row(&rows, &address(ISSUER, d)).get("defined").is_none(),
            "{d}"
        );
    }
    assert_eq!(row(&rows, &address(ISSUER, "d02"))["defined"], true);
}

#[test]
fn following_fences_an_award_held_by_a_follow_past_the_relay_filter() {
    let b = address(ISSUER, "b");
    let followed = award(ISSUER, &b, &[HOLDER], 900);
    // 500 follows fill the award filter; the holder is the 501st and sorts last.
    let mut keys: Vec<String> = (1..=500u32).map(|n| format!("{n:064x}")).collect();
    keys.push(pk(HOLDER));
    let tags = keys.iter().map(|k| tag(&["p", k])).collect();
    // The award is already retained; only its deletion read can find the deletion.
    let stored = vec![event(READER, 3, tags, "", 1), followed.clone()];
    let query = json!({"source":"badges","show":"following","account":pk(READER)});
    let rows = relay_rows(query.clone(), &stored, &[], false);
    assert_eq!(field(&rows, "address"), vec![b.as_str()]);
    assert_eq!(row(&rows, &b)["holders"], json!(1));
    let held = vec![delete(ISSUER, "e", &followed.id, 2000)];
    assert!(relay_rows(query, &stored, &held, false).is_empty());
}
