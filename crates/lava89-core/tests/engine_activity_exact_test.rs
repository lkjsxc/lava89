//! Following Activity rows keep the exact act edge even when the note further down is visible.
mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{Engine, activity_data::Request};
use serde_json::{Value, json};

fn following(e: &mut Engine, owner: &str) -> Test<Vec<Value>> {
    let request: Request =
        serde_json::from_value(json!({"kind":"following","account":owner,"limit":10}))?;
    Ok(e.ask_activity(1, "fixture".into(), request, 100_000).rows)
}
fn by_id<'a>(rows: &'a [Value], id: &str) -> Test<&'a Value> {
    Ok(rows.iter().find(|row| row["id"] == id).ok_or("row")?)
}
#[test]
fn muted_intermediate_act_stays_the_exact_edge_over_a_visible_terminal() -> Test {
    let mut e = Engine::new();
    let owner = event(1, 1, 1, "owner", vec![])?;
    let terminal = event(4, 2, 1, "visible terminal", vec![])?;
    let between = act(5, 3, 7, "+", &terminal)?;
    let outer = act(2, 4, 7, "+", &between)?;
    let direct_target = event(6, 5, 1, "direct target", vec![])?;
    let direct = act(3, 6, 7, "+", &direct_target)?;
    let lost = event(3, 7, 7, "+", vec![vec!["e".into(), "b".repeat(64)]])?;
    let follow = event(
        1,
        8,
        3,
        "",
        vec![
            vec!["p".into(), outer.pubkey.clone()],
            vec!["p".into(), direct.pubkey.clone()],
        ],
    )?;
    let mute = event(
        1,
        9,
        10000,
        "",
        vec![vec!["p".into(), between.pubkey.clone()]],
    )?;
    put(
        &mut e,
        &[
            &owner,
            &terminal,
            &between,
            &outer,
            &direct_target,
            &direct,
            &lost,
            &follow,
            &mute,
        ],
    );
    let rows = following(&mut e, &owner.pubkey)?;
    let row = by_id(&rows, &terminal.id)?;
    assert_eq!(row["actor"]["pubkey"], outer.pubkey);
    assert_eq!(row["eventContextRoot"], outer.id);
    assert_eq!(row["eventContext"][0]["id"], between.id);
    assert_eq!(row["eventContext"][0]["state"], "muted");
    assert!(row["eventContext"][0].get("note").is_none());
    let row = by_id(&rows, &"b".repeat(64))?;
    assert_ne!(row["eventContext"][0]["state"], "ok");
    assert!(row.get("note").is_none());
    let row = by_id(&rows, &direct_target.id)?;
    assert_eq!(row["eventContext"][0]["id"], direct_target.id);
    assert_eq!(row["eventContext"][0]["state"], "ok");
    assert_eq!(row["note"]["id"], direct_target.id);
    assert!(row.get("source").is_none());
    Ok(())
}
#[test]
fn reply_rows_carry_the_followed_persons_own_post() -> Test {
    let mut e = Engine::new();
    let owner = event(1, 1, 1, "owner", vec![])?;
    let parent = event(4, 2, 1, "parent", vec![])?;
    let reply = event(
        2,
        3,
        1,
        "reply",
        vec![vec![
            "e".into(),
            parent.id.clone(),
            "".into(),
            "reply".into(),
        ]],
    )?;
    let follow = event(1, 4, 3, "", vec![vec!["p".into(), reply.pubkey.clone()]])?;
    put(&mut e, &[&owner, &parent, &reply, &follow]);
    let rows = following(&mut e, &owner.pubkey)?;
    let row = by_id(&rows, &parent.id)?;
    assert_eq!(row["type"], "reply");
    assert_eq!(row["note"]["id"], parent.id);
    assert_eq!(row["source"]["id"], reply.id, "{row}");
    Ok(())
}
