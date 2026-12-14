#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The `badges` source (NIP-58): pinned pairs, award checks, spoofs, the
//! legacy profile list, replaceable definitions, mutes, deletions and views.
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
#[path = "engine_badges_support/mod.rs"]
mod support;
use common::{event, tag};
use lava89_core::engine::Engine;
use serde_json::{Value, json};
use support::{address, award, definition, field, holder, open, pk, profile};

const HOLDER: u8 = 1;
const ISSUER: u8 = 4;
const SPOOFER: u8 = 6;

fn insert(e: &mut Engine, events: &[&lava89_protocol::NostrEvent]) {
    for ev in events {
        e.store.insert((*ev).clone(), None);
    }
}

#[test]
fn pinned_pairs_count_only_awards_their_issuer_signed_for_the_holder() {
    let mut e = Engine::new();
    let brave = address(ISSUER, "brave");
    let kind = address(ISSUER, "kind");
    let swap = address(ISSUER, "swap");
    let other = address(ISSUER, "other");
    let lost = address(ISSUER, "lost");
    let good = award(ISSUER, &brave, &[HOLDER], 50);
    // A spoofer signs an "award" of the issuer's badge.
    let forged = award(SPOOFER, &kind, &[HOLDER], 51);
    // A real award, but of a different badge than the pair claims.
    let swapped = award(ISSUER, &brave, &[HOLDER], 52);
    // A real award of that badge, to someone else.
    let elsewhere = award(ISSUER, &other, &[7], 53);
    let unpinned = award(ISSUER, &address(ISSUER, "extra"), &[HOLDER, 7], 60);
    let missing = "f".repeat(64);
    let list = profile(
        HOLDER,
        10008,
        &[
            (&brave, &good.id),
            (&kind, &forged.id),
            (&swap, &swapped.id),
            (&other, &elsewhere.id),
            (&lost, &missing),
        ],
        70,
    );
    insert(
        &mut e,
        &[
            &good,
            &forged,
            &swapped,
            &elsewhere,
            &unpinned,
            &list,
            &definition(ISSUER, "brave", "Brave", 10),
        ],
    );
    let (rows, evidence) = holder(&mut e, HOLDER);
    assert_eq!(
        field(&rows, "address"),
        vec![brave.as_str(), lost.as_str(), &address(ISSUER, "extra")]
    );
    assert_eq!(
        field(&rows, "status"),
        vec!["verified", "checking", "verified"]
    );
    assert_eq!(rows[0]["pinned"], 0);
    assert_eq!(rows[1]["pinned"], 4);
    assert!(rows[2].get("pinned").is_none());
    assert_eq!(rows[0]["awardId"], json!(good.id));
    assert_eq!(rows[0]["awardedAt"], 50_000);
    assert_eq!(rows[0]["name"], "Brave");
    assert_eq!(rows[0]["thumb"], "https://badges.test/brave-256.png");
    assert_eq!(rows[0]["image"], "https://badges.test/brave.png");
    assert_eq!(rows[0]["issuer"]["pubkey"], json!(pk(ISSUER)));
    assert!(rows[0]["naddr"].as_str().unwrap().starts_with("naddr1"));
    // The definition of "lost" is not known: the identifier stands in.
    assert!(rows[1].get("defined").is_none() && rows[1]["identifier"] == "lost");
    // forged, swapped and elsewhere were claimed and refused.
    assert_eq!(evidence, json!({"refused": 3}));
    // An unpinned forged award is refused too, and never a row.
    insert(
        &mut e,
        &[&award(SPOOFER, &address(ISSUER, "fake"), &[HOLDER], 80)],
    );
    let (rows, evidence) = holder(&mut e, HOLDER);
    assert_eq!(rows.len(), 3);
    assert_eq!(evidence, json!({"refused": 4}));
}

#[test]
fn the_newer_profile_list_wins_across_both_kinds() {
    let mut e = Engine::new();
    let a = address(ISSUER, "a");
    let b = address(ISSUER, "b");
    let award_a = award(ISSUER, &a, &[HOLDER], 10);
    let award_b = award(ISSUER, &b, &[HOLDER], 11);
    insert(&mut e, &[&award_a, &award_b]);
    insert(&mut e, &[&profile(HOLDER, 30008, &[(&a, &award_a.id)], 20)]);
    let (rows, _) = holder(&mut e, HOLDER);
    assert_eq!(field(&rows, "address"), vec![a.as_str(), b.as_str()]);
    assert_eq!(rows[0]["pinned"], 0);
    assert!(rows[1].get("pinned").is_none());
    // A newer kind-10008 list replaces the deprecated one.
    insert(&mut e, &[&profile(HOLDER, 10008, &[(&b, &award_b.id)], 30)]);
    let (rows, _) = holder(&mut e, HOLDER);
    assert_eq!(field(&rows, "address"), vec![b.as_str(), a.as_str()]);
    assert_eq!(rows[0]["pinned"], 0);
    // A legacy set with another `d` is not a profile list.
    insert(&mut e, &[&profile(HOLDER, 30008, &[(&a, &award_a.id)], 40)]);
    let set = event(
        HOLDER,
        30008,
        vec![
            tag(&["d", "favourites"]),
            tag(&["a", &a]),
            tag(&["e", &award_a.id]),
        ],
        "",
        50,
    );
    insert(&mut e, &[&set]);
    let (rows, _) = holder(&mut e, HOLDER);
    assert_eq!(rows[0]["address"], json!(a));
}

#[test]
fn definitions_replace_and_deleted_awards_stop_counting() {
    let mut e = Engine::new();
    let a = address(ISSUER, "a");
    let given = award(ISSUER, &a, &[HOLDER], 10);
    insert(
        &mut e,
        &[
            &given,
            &profile(HOLDER, 10008, &[(&a, &given.id)], 20),
            &definition(ISSUER, "a", "Old name", 5),
            &definition(ISSUER, "a", "New name", 6),
        ],
    );
    let (rows, _) = holder(&mut e, HOLDER);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["name"], "New name");
    assert_eq!(rows[0]["status"], "verified");
    let deletion = event(ISSUER, 5, vec![tag(&["e", &given.id])], "", 30);
    insert(&mut e, &[&deletion]);
    let (rows, _) = holder(&mut e, HOLDER);
    assert_eq!(field(&rows, "status"), vec!["checking"]);
    assert!(rows[0].get("awardId").is_none());
}

#[test]
fn a_badge_lists_its_recipients_once_newest_first_without_muted_people() {
    let mut e = Engine::new();
    let a = address(ISSUER, "a");
    insert(
        &mut e,
        &[
            &definition(ISSUER, "a", "A", 1),
            &award(ISSUER, &a, &[2, 3], 10),
            &award(ISSUER, &a, &[3, 5], 20),
            &award(SPOOFER, &a, &[7], 30),
            &award(ISSUER, &address(ISSUER, "b"), &[8], 40),
        ],
    );
    let query = json!({"source":"badges","tag":a,"account":pk(HOLDER)});
    let (rows, _) = open(&mut e, query.clone());
    assert_eq!(rows[0]["kind"], "badge");
    assert_eq!(rows[0]["holders"], 3);
    let people: Vec<Value> = rows[1..]
        .iter()
        .map(|r| r["person"]["pubkey"].clone())
        .collect();
    assert_eq!(people, vec![json!(pk(3)), json!(pk(5)), json!(pk(2))]);
    assert_eq!(rows[1]["at"], 20_000);
    assert_eq!(rows[1]["kind"], "badge-holder");
    // The reader mutes recipient 5, then the issuer.
    let mute = |at, who: &[u8]| {
        let tags = who.iter().map(|n| tag(&["p", &pk(*n)])).collect();
        event(HOLDER, 10000, tags, "", at)
    };
    insert(&mut e, &[&mute(50, &[5])]);
    let (rows, _) = open(&mut e, query.clone());
    assert_eq!(rows[0]["holders"], 2);
    insert(&mut e, &[&mute(60, &[5, ISSUER])]);
    let (rows, _) = open(&mut e, query);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["holders"], 0);
}

#[test]
fn lists_rank_badges_by_their_newest_award_in_scope() {
    let mut e = Engine::new();
    let a = address(ISSUER, "a");
    let b = address(ISSUER, "b");
    let c = address(2, "c");
    insert(
        &mut e,
        &[
            &event(HOLDER, 3, vec![tag(&["p", &pk(3)])], "", 1),
            &award(ISSUER, &a, &[3, 5], 10),
            &award(ISSUER, &b, &[5], 20),
            &award(SPOOFER, &b, &[3], 30),
            &definition(2, "c", "Unawarded", 15),
        ],
    );
    let recent = open(&mut e, json!({"source":"badges","account":pk(HOLDER)})).0;
    assert_eq!(
        field(&recent, "address"),
        vec![b.as_str(), c.as_str(), a.as_str()]
    );
    assert_eq!(field(&recent, "kind"), vec!["badge"; 3]);
    assert_eq!(recent[0]["holders"], 1);
    assert_eq!(recent[1]["holders"], 0);
    assert_eq!(recent[2]["holders"], 2);
    let following = open(
        &mut e,
        json!({"source":"badges","show":"following","account":pk(HOLDER)}),
    )
    .0;
    // Only follow 3's award counts; the forged award to 3 does not.
    assert_eq!(field(&following, "address"), vec![a.as_str()]);
    assert_eq!(following[0]["holders"], 1);
    assert_eq!(following[0]["recent"][0]["pubkey"], json!(pk(3)));
    let mine = open(&mut e, json!({"source":"badges","show":"mine"})).0;
    assert!(mine.is_empty());
}
