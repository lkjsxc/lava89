#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The `badges` source after review: a muted holder, unresolved pins beside a
//! retained award, deletions discovered by a Badges view alone, and which
//! definitions a long view asks for.
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
#[path = "engine_badges_support/mod.rs"]
mod support;
use common::{event, tag};
use engine_review_support::{RELAY, accept, frames, output};
use lava89_core::engine::{Engine, protocol as p, wire};
use lava89_protocol::{NostrEvent, matches_filter, parse_filter_value};
use serde_json::{Value, json};
use support::{address, award, definition, field, open, pk, profile};

const HOLDER: u8 = 1;
const READER: u8 = 2;
const OTHER_READER: u8 = 3;
const ISSUER: u8 = 4;
const SPOOFER: u8 = 6;

fn insert(e: &mut Engine, events: &[&NostrEvent]) {
    for ev in events {
        e.store.insert((*ev).clone(), None);
    }
}
fn as_reader(e: &mut Engine, reader: u8) -> (Vec<Value>, Value) {
    open(
        e,
        json!({"source":"badges","pubkey":pk(HOLDER),"account":pk(reader)}),
    )
}
fn mute(reader: u8, who: &[u8], at: u64) -> NostrEvent {
    let tags = who.iter().map(|n| tag(&["p", &pk(*n)])).collect();
    event(reader, 10000, tags, "", at)
}

#[test]
fn a_muted_holder_shows_nothing_to_that_reader_and_nothing_is_asked() {
    let mut e = Engine::new();
    let a = address(ISSUER, "a");
    let given = award(ISSUER, &a, &[HOLDER], 10);
    let forged = award(SPOOFER, &address(ISSUER, "b"), &[HOLDER], 11);
    insert(
        &mut e,
        &[
            &given,
            &forged,
            &profile(HOLDER, 10008, &[(&a, &given.id)], 20),
        ],
    );
    let (rows, evidence) = as_reader(&mut e, READER);
    assert_eq!(field(&rows, "status"), vec!["verified"]);
    assert_eq!(evidence, json!({"refused": 1}));
    // A public mute: no pins, no awards, no refused count, and the reason.
    insert(&mut e, &[&mute(READER, &[HOLDER], 30)]);
    let (rows, evidence) = as_reader(&mut e, READER);
    assert!(rows.is_empty(), "{rows:?}");
    assert_eq!(evidence, json!({"refused": 0, "muted": true}));
    // Another account's view is its own.
    let (rows, evidence) = as_reader(&mut e, OTHER_READER);
    assert_eq!(rows.len(), 1);
    assert_eq!(evidence, json!({"refused": 1}));
    // A private mute hides the holder the same way.
    let private = event(OTHER_READER, 10000, vec![], "encrypted", 31);
    e.private_lists
        .insert(private.id.clone(), vec![vec!["p".into(), pk(HOLDER)]]);
    insert(&mut e, &[&private]);
    let (rows, evidence) = as_reader(&mut e, OTHER_READER);
    assert!(rows.is_empty(), "{rows:?}");
    assert_eq!(evidence["muted"], true);
    // Unmuting brings everything back.
    insert(&mut e, &[&mute(READER, &[], 40)]);
    let (rows, evidence) = as_reader(&mut e, READER);
    assert_eq!(field(&rows, "status"), vec!["verified"]);
    assert_eq!(evidence, json!({"refused": 1}));
}

#[test]
fn a_muted_holder_is_not_read_from_relays() {
    let reads = |muted: bool| {
        let mut e = Engine::new();
        if muted {
            insert(&mut e, &[&mute(READER, &[HOLDER], 30)]);
        }
        e.network.configure(vec![RELAY.into()], 200_000);
        let _ = as_reader(&mut e, READER);
        e.network.connected(RELAY, 210_001);
        for t in 0..20 {
            e.tick(210_002 + t * 500);
        }
        frames(&mut e)
            .into_iter()
            .filter(|f| f[0] == "REQ")
            .flat_map(|f| f.as_array().unwrap()[2..].to_vec())
            .any(|f| f["kinds"] == json!([8]) && f["#p"] == json!([pk(HOLDER)]))
    };
    assert!(reads(false));
    assert!(!reads(true));
}

#[test]
fn an_unresolved_pin_shows_its_badge_when_another_award_of_it_is_retained() {
    let mut e = Engine::new();
    let a = address(ISSUER, "a");
    let b = address(ISSUER, "b");
    let c = address(ISSUER, "c");
    let other_award_of_a = award(ISSUER, &a, &[HOLDER], 10);
    let award_of_c = award(ISSUER, &c, &[HOLDER], 11);
    // "a" points at an award that is not retained; "b" points at the award of "c".
    let list = profile(
        HOLDER,
        10008,
        &[(&a, &"f".repeat(64)), (&b, &award_of_c.id)],
        20,
    );
    insert(&mut e, &[&other_award_of_a, &award_of_c, &list]);
    let (rows, evidence) = open(&mut e, json!({"source":"badges","pubkey":pk(HOLDER)}));
    assert_eq!(field(&rows, "address"), vec![a.as_str(), c.as_str()]);
    assert_eq!(field(&rows, "status"), vec!["verified", "verified"]);
    assert_eq!(rows[0]["pinned"], 0);
    assert_eq!(rows[0]["awardId"], json!(other_award_of_a.id));
    // The wrong pair is refused once; the award still counts for its own badge.
    assert!(rows[1].get("pinned").is_none());
    assert_eq!(rows[1]["awardId"], json!(award_of_c.id));
    assert_eq!(evidence, json!({"refused": 1}));
}

/// Opens only a Badges holder view against one relay that answers every REQ
/// from `held`, then returns the rows the view draws from what it learned. The relay also sends deletions by
/// anyone that name a requested target, as a careless relay may.
fn against_relay(held: &[NostrEvent]) -> Vec<Value> {
    let mut e = Engine::new();
    e.input(
        p::Input::Configure {
            relays: vec![RELAY.into()],
        },
        0,
    );
    let mut s = wire::Session::default();
    let query = json!({"source":"badges","pubkey":pk(HOLDER),"account":pk(READER)});
    accept(
        &mut s,
        &mut e,
        json!({"t":"open","sub":"b","query":query.clone()}),
        0,
    );
    accept(
        &mut s,
        &mut e,
        json!({"t":"window","sub":"b","anchor":"top","before":0,"after":50}),
        0,
    );
    e.network.connected(RELAY, 1);
    for now in (100..20_000).step_by(100) {
        for f in frames(&mut e).iter().filter(|f| f[0] == "REQ") {
            for raw in &f.as_array().unwrap()[2..] {
                let mut filter = parse_filter_value(raw).expect("filter");
                if filter.kinds.as_deref() == Some(&[5]) {
                    filter.authors = None;
                }
                for ev in held.iter().filter(|ev| matches_filter(ev, &filter)) {
                    let text = json!(["EVENT", f[1], ev]).to_string();
                    if let Some(ev) = e.network.message(RELAY, &text, now) {
                        e.enqueue(RELAY.into(), ev);
                    }
                }
            }
            e.network
                .message(RELAY, &json!(["EOSE", f[1]]).to_string(), now);
        }
        e.tick(now);
        output(&mut s, &mut e);
    }
    open(&mut e, query).0
}

#[test]
fn a_badges_view_alone_finds_deletions_of_what_it_shows() {
    let a = address(ISSUER, "a");
    let b = address(ISSUER, "b");
    let revoked = award(ISSUER, &a, &[HOLDER], 10);
    let kept = award(ISSUER, &b, &[HOLDER], 11);
    let fixtures = vec![
        revoked.clone(),
        kept.clone(),
        definition(ISSUER, "a", "A", 5),
        definition(ISSUER, "b", "B", 5),
    ];
    let rows = against_relay(&fixtures);
    assert_eq!(field(&rows, "address"), vec![b.as_str(), a.as_str()]);
    assert_eq!(rows[0]["name"], "B");
    let mut deleting = fixtures;
    deleting.extend([
        // The issuer revokes one award by id, and retires badge b's definition.
        event(ISSUER, 5, vec![tag(&["e", &revoked.id])], "", 30),
        event(ISSUER, 5, vec![tag(&["a", &b])], "", 31),
        // Someone else cannot revoke the other award.
        event(SPOOFER, 5, vec![tag(&["e", &kept.id])], "", 32),
    ]);
    let rows = against_relay(&deleting);
    assert_eq!(field(&rows, "address"), vec![b.as_str()]);
    assert_eq!(field(&rows, "status"), vec!["verified"]);
    assert_eq!(rows[0]["awardId"], json!(kept.id));
    assert!(rows[0].get("defined").is_none(), "{:?}", rows[0]);
}

#[test]
fn a_long_view_asks_first_for_the_definitions_it_lacks() {
    let mut e = Engine::new();
    for i in 0..70u64 {
        let d = format!("d{i:02}");
        insert(
            &mut e,
            &[&award(ISSUER, &address(ISSUER, &d), &[HOLDER], 100 + i)],
        );
        if i < 64 {
            insert(&mut e, &[&definition(ISSUER, &d, &d, 1)]);
        }
    }
    e.network.configure(vec![RELAY.into()], 200_000);
    let _ = open(&mut e, json!({"source":"badges","pubkey":pk(HOLDER)}));
    e.network.connected(RELAY, 210_001);
    for t in 0..20 {
        e.tick(210_002 + t * 500);
    }
    let asked: Vec<Value> = frames(&mut e)
        .into_iter()
        .filter(|f| f[0] == "REQ")
        .flat_map(|f| f.as_array().unwrap()[2..].to_vec())
        .filter(|f| f["kinds"] == json!([30009]))
        .flat_map(|f| f["#d"].as_array().cloned().unwrap_or_default())
        .collect();
    for i in 64..70 {
        assert!(asked.contains(&json!(format!("d{i}"))), "{i}: {asked:?}");
    }
}
