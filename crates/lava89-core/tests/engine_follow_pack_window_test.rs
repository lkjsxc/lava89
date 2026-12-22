#![allow(clippy::expect_used)]
//! Whole membership and partial profile windows must never race into a stale edit.
#[path = "list_fresh/support.rs"]
mod fresh;
#[path = "engine_pins/support.rs"]
mod support;
use fresh::*;
use lava89_core::engine::{
    Engine,
    protocol::{Action, FollowSelection},
    wire,
};
use serde_json::{Value, json};
use support::{NOW, accept, event, output};

fn tags(keys: &[String]) -> Vec<Vec<String>> {
    let mut tags = vec![vec!["d".into(), "pack".into()]];
    tags.extend(keys.iter().map(|key| vec!["p".into(), key.clone()]));
    tags
}

fn open(e: &mut Engine, s: &mut wire::Session, address: &str) -> Vec<Value> {
    for (sub, source) in [("card", "follow-packs"), ("members", "list")] {
        accept(
            s,
            e,
            json!({"t":"open","sub":sub,"query":{"source":source,"tag":address,"account":pk(1)}}),
            NOW,
        );
        accept(
            s,
            e,
            json!({"t":"window","sub":sub,"anchor":"top","before":0,"after":800}),
            NOW,
        );
    }
    e.tick(NOW + 1);
    output(s, e)
}

fn rows<'a>(out: &'a [Value], sub: &str) -> &'a [Value] {
    out.iter()
        .rev()
        .find(|o| o["t"] == "rows" && o["sub"] == sub)
        .and_then(|o| o["rows"].as_array())
        .expect("wire rows")
}

fn keys(people: &[Value]) -> Vec<String> {
    people
        .iter()
        .map(|p| p["key"].as_str().expect("member key").to_owned())
        .collect()
}

#[test]
fn current_revision_owns_the_entire_batch_even_with_a_narrow_hydration_window() {
    let old: Vec<_> = (0..220).map(|i| format!("{i:064x}")).collect();
    let mut new = old.clone();
    for i in [0, 100, 219] {
        new[i] = format!("{:064x}", i + 300);
    }
    new.swap(9, 204);
    let before = event(9, 39089, 10, "", tags(&old));
    let after = event(9, 39089, 11, "", tags(&new));
    let address = format!("39089:{}:pack", pk(9));
    let mut e = Engine::new();
    e.store.insert(before.clone(), None);
    let mut s = wire::Session::default();
    let initial = open(&mut e, &mut s, &address);
    for sub in ["card", "members"] {
        assert!(
            initial.iter().any(|out| out["t"] == "cache.policy"
                && out["sub"] == sub
                && out["allow"] == false)
        );
    }
    assert_eq!(keys(rows(&initial, "members")), old);
    assert_eq!(rows(&initial, "card")[0]["key"], before.id);
    accept(
        &mut s,
        &mut e,
        json!({"t":"window","sub":"members","anchor":{"key":old[110]},"before":30,"after":30}),
        NOW + 2,
    );
    e.tick(NOW + 3);
    let narrow = output(&mut s, &mut e);
    let window = rows(&narrow, "members");
    assert!((60..=61).contains(&window.len()), "{}", window.len());
    assert!(keys(window).contains(&old[100]));
    e.enqueue(FAST.into(), after.clone());
    let mut changed = vec![];
    for offset in 4..12 {
        e.tick(NOW + offset * 100);
        changed.extend(output(&mut s, &mut e));
    }
    assert!(e.store.get(&after.id).is_some());
    let card = changed
        .iter()
        .filter(|o| o["sub"] == "card")
        .find_map(|o| {
            o["rows"].as_array().and_then(|r| r.first()).or_else(|| {
                o["ops"]
                    .as_array()?
                    .iter()
                    .find_map(|op| op["rows"].as_array()?.first())
            })
        })
        .expect("live replacement");
    assert_eq!(card["key"], after.id);
    assert_eq!(card["membership"]["account"], pk(1));
    let selected = keys(
        card["membership"]["people"]
            .as_array()
            .expect("full membership"),
    );
    assert_eq!(selected, new);
    let mut selection = FollowSelection {
        address: Some(address),
        revision: Some(before.id),
        pubkeys: old,
    };
    assert_eq!(
        e.check_follow_selection(&pk(1), &selection),
        Err("stale-list")
    );
    selection.revision = Some(after.id.clone());
    assert_eq!(
        e.check_follow_selection(&pk(1), &selection),
        Err("stale-list")
    );
    selection.pubkeys = selected;
    let mut writer = engine(&after);
    let out = act(&mut writer, &pk(1), Action::FollowMany(selection));
    assert_eq!(refused(&out), None);
    let frames = sent(&mut writer);
    for relay in [FAST, SLOW] {
        answer(&mut writer, relay, read(&frames, relay, 3), None, NOW + 150);
    }
    let out = writer.drain();
    assert_eq!(
        signed(&out).expect("current selection").tags,
        after.tags[1..]
    );
}

#[test]
fn pack_limits_apply_to_both_views_and_leave_ordinary_lists_alone() {
    let all: Vec<_> = (0..501).map(|i| format!("{i:064x}")).collect();
    for (kind, expected) in [(39089, 500), (30000, 501), (39089, 1)] {
        let mut t = tags(&all);
        if expected == 1 {
            t.truncate(2);
            t.resize(4096, vec!["t".into(), "pad".into()]);
            t.push(p(3));
        }
        let mut e = Engine::new();
        e.store.insert(event(9, kind, 10, "", t), None);
        let address = format!("{kind}:{}:pack", pk(9));
        let out = open(&mut e, &mut wire::Session::default(), &address);
        let list = rows(&out, "members");
        assert_eq!(keys(list), all[..expected]);
        if kind == 39089 {
            let card = &rows(&out, "card")[0];
            assert_eq!(card["limited"], true);
            assert_eq!(card["members"], expected);
            assert_eq!(card["membership"]["people"], json!(list));
        }
    }
}

#[test]
fn missing_empty_and_oversized_identifiers_do_not_fall_back_to_generic_list_matching() {
    for d in [None, Some(String::new()), Some("x".repeat(257))] {
        let mut tags = vec![p(3)];
        if let Some(id) = d.clone() {
            tags.push(vec!["d".into(), id]);
        }
        let mut e = Engine::new();
        e.store.insert(event(9, 39089, 10, "", tags), None);
        let address = format!("39089:{}:{}", pk(9), d.unwrap_or_default());
        let out = open(&mut e, &mut wire::Session::default(), &address);
        for sub in ["card", "members"] {
            assert!(rows(&out, sub).is_empty());
        }
    }
}
