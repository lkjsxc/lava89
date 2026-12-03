mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{
    Engine,
    activity_data::{Answer, Request},
};
use lava89_protocol::NostrEvent;
use serde_json::json;

fn manifest(seed: u64, at: u64, kind: u64, id: &str, title: &str) -> Test<NostrEvent> {
    let mut tags = vec![
        vec!["x".into(), "a".repeat(64)],
        vec!["title".into(), title.into()],
        vec!["t".into(), "tools".into()],
    ];
    if kind == 35129 {
        tags.push(vec!["d".into(), id.into()]);
    }
    event(seed, at, kind, title, tags)
}
fn address(m: &NostrEvent, id: &str) -> String {
    format!("{}:{}:{id}", m.kind, m.pubkey)
}
fn reaction(
    seed: u64,
    at: u64,
    target: &NostrEvent,
    coordinate: Option<String>,
) -> Test<NostrEvent> {
    let mut tags = vec![
        vec!["e".into(), target.id.clone()],
        vec!["k".into(), target.kind.to_string()],
    ];
    if let Some(a) = coordinate {
        tags.push(vec!["a".into(), a]);
    }
    event(seed, at, 7, "+", tags)
}
fn ask(engine: &mut Engine, account: &str) -> Test<Answer> {
    let q: Request =
        serde_json::from_value(json!({"kind":"napplet-picks","account":account,"limit":64}))?;
    Ok(engine.ask_activity(1, "picks".into(), q, 100_000))
}
#[test]
fn ranked_verified_coordinates_distinct_actors_and_account_fallback() -> Test {
    let mut engine = Engine::new();
    let old = manifest(6, 1, 35129, "tool:one", "Old")?;
    let new = manifest(6, 10, 35129, "tool:one", "New")?;
    let other = manifest(7, 12, 35129, "two", "Other")?;
    let fallback = manifest(4, 13, 35129, "fallback", "Followed author")?;
    let snapshot = manifest(8, 14, 5129, "", "Snapshot")?;
    let root = manifest(9, 15, 15129, "", "Root")?;
    let a = reaction(2, 20, &old, Some(address(&old, "tool:one")))?;
    let duplicate = reaction(2, 21, &new, Some(address(&new, "tool:one")))?;
    let b = reaction(3, 22, &new, None)?;
    let c = reaction(2, 23, &other, None)?;
    let d = reaction(3, 24, &snapshot, None)?;
    let e = reaction(4, 25, &root, None)?;
    let unknown_address = format!("35129:{}:unknown", other.pubkey);
    let missing = event(
        4,
        26,
        7,
        "+",
        vec![vec!["a".into(), unknown_address.clone()]],
    )?;
    let outsider = reaction(10, 27, &new, None)?;
    let follows = event(
        1,
        29,
        3,
        "",
        vec![
            vec!["p".into(), a.pubkey.clone()],
            vec!["p".into(), b.pubkey.clone()],
            vec!["p".into(), fallback.pubkey.clone()],
        ],
    )?;
    let secondary = event(11, 30, 3, "", vec![vec!["p".into(), other.pubkey.clone()]])?;
    put(
        &mut engine,
        &[
            &old, &new, &other, &fallback, &snapshot, &root, &a, &duplicate, &b, &c, &d, &e,
            &missing, &outsider, &follows, &secondary,
        ],
    );
    let result = ask(&mut engine, &follows.pubkey)?;
    assert!(!result.pending);
    assert_eq!(result.rows.len(), 6);
    let top = &result.rows[0];
    assert_eq!(top["key"], address(&new, "tool:one"));
    assert_eq!(top["manifest"]["id"], new.id);
    assert_eq!(top["manifest"]["tags"], json!(["tools"]));
    assert_eq!(top["reactorCount"], 2);
    assert_eq!(top["reactors"][0]["pubkey"], b.pubkey);
    assert_eq!(top["reactors"][1]["pubkey"], a.pubkey);
    assert_eq!(top["lastReactionAt"], 22_000);
    assert_eq!(result.rows[1]["key"], unknown_address);
    assert_eq!(result.rows[1]["resolution"], "unavailable");
    assert_eq!(result.rows[2]["manifest"]["id"], root.id);
    assert_eq!(result.rows[3]["manifest"]["id"], snapshot.id);
    assert_eq!(result.rows[4]["manifest"]["id"], other.id);
    assert_eq!(result.rows[5]["source"], "followed-author");
    assert_eq!(result.rows[5]["manifest"]["id"], fallback.id);
    let switched = ask(&mut engine, &secondary.pubkey)?;
    assert_eq!(switched.rows.len(), 1);
    assert_eq!(switched.rows[0]["source"], "followed-author");
    assert_eq!(switched.rows[0]["manifest"]["id"], other.id);
    assert!(ask(&mut engine, "")?.rows.is_empty());
    Ok(())
}
