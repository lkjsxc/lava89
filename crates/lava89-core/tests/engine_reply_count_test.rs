//! A note's reply count names its direct replies only (owner Post 293288,
//! 2026-12-16); its thread still shows every reply at every depth.
#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::{accept, output};
use lava89_core::engine::{Engine, rows, wire};
use lava89_protocol::{EventTemplate, NostrEvent, finalize_event, generate_secret_key};
use serde_json::json;

fn note(at: u64, kind: u64, tags: &[&[&str]]) -> NostrEvent {
    let tags = tags
        .iter()
        .map(|t| t.iter().map(|s| (*s).to_owned()).collect())
        .collect();
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: at,
            kind,
            content: format!("note {at}"),
            tags,
        },
        &generate_secret_key(),
    )
    .expect("signed fixture")
}
fn count(e: &Engine, event: &NostrEvent) -> usize {
    rows::row(&e.store, event, None, 0).counts.replies
}
fn thread_ids(e: &mut Engine, focus: &str) -> Vec<String> {
    let mut s = wire::Session::default();
    let query = json!({"source":"thread","id":focus});
    accept(&mut s, e, json!({"t":"open","sub":"t","query":query}), 0);
    let frame = output(&mut s, e)
        .into_iter()
        .rev()
        .find(|v| v["t"] == "rows" && v["sub"] == "t")
        .expect("rows frame");
    let rows = frame["rows"].as_array().expect("rows").iter();
    rows.map(|r| r["id"].as_str().expect("id").to_owned())
        .collect()
}

#[test]
fn nip10_counts_name_direct_replies_in_marked_and_positional_forms() {
    let root = note(1, 1, &[]);
    let r = root.id.as_str();
    let marked = note(2, 1, &[&["e", r, "", "root"]]);
    let marked_child = note(
        3,
        1,
        &[&["e", r, "", "root"], &["e", &marked.id, "", "reply"]],
    );
    let positional = note(4, 1, &[&["e", r]]);
    let positional_child = note(5, 1, &[&["e", r], &["e", &positional.id]]);
    let mut e = Engine::new();
    let all = [
        &root,
        &marked,
        &marked_child,
        &positional,
        &positional_child,
    ];
    for event in all {
        e.store.insert(event.clone(), None);
    }
    assert_eq!(count(&e, &root), 2, "replies to replies are not counted");
    assert_eq!(count(&e, &marked), 1);
    assert_eq!(count(&e, &positional), 1);
    assert_eq!(count(&e, &marked_child), 0);
    let shown = thread_ids(&mut e, &root.id);
    for event in all {
        assert!(shown.contains(&event.id), "the thread keeps every depth");
    }
}

#[test]
fn nip22_counts_name_comments_whose_parent_is_the_note() {
    let article = note(1, 30023, &[&["d", "a"]]);
    let a = article.id.as_str();
    let scope: &[&str] = &["K", "30023"];
    let comment = note(2, 1111, &[&["E", a], scope, &["e", a], &["k", "30023"]]);
    let c = comment.id.as_str();
    let answer = note(3, 1111, &[&["E", a], scope, &["e", c], &["k", "1111"]]);
    let mut e = Engine::new();
    for event in [&article, &comment, &answer] {
        e.store.insert(event.clone(), None);
    }
    assert_eq!(
        count(&e, &article),
        1,
        "the root-scoped answer is not direct"
    );
    assert_eq!(count(&e, &comment), 1);
    assert_eq!(count(&e, &answer), 0);
}
