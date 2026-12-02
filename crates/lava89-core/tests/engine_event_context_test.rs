mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{Engine, activity_data::Request, wire::Session};
use serde_json::{Value, json};

fn project(engine: &mut Engine, q: Value, id: &str) -> Test<Value> {
    let mut session = Session::default();
    let _ = engine.drain();
    open(&mut session, engine, "context", q, 1000)?;
    row(&output(&mut session, engine)?, id)
}

#[test]
fn opened_act_retains_exact_target_and_nested_act_identity() -> Test {
    let note = event(1, 10, 1, "terminal", vec![])?;
    let reaction = act(2, 11, 7, "⭐", &note)?;
    let repost = act(3, 12, 16, "", &reaction)?;
    let outer = act(4, 13, 6, "", &repost)?;
    let mut engine = Engine::new();
    put(&mut engine, &[&note, &reaction, &repost, &outer]);
    let projected = project(
        &mut engine,
        json!({"source":"thread","id":outer.id}),
        &outer.id,
    )?;
    assert_eq!(projected["selfAct"]["id"], outer.id);
    let edge = &projected["eventContext"][0];
    assert_eq!(edge["id"], repost.id);
    assert_eq!(edge["note"]["selfAct"]["id"], repost.id);
    let edge = &edge["note"]["eventContext"][0];
    assert_eq!(edge["id"], reaction.id);
    assert_eq!(edge["note"]["selfAct"]["id"], reaction.id);
    let edge = &edge["note"]["eventContext"][0];
    assert_eq!(edge["note"]["id"], note.id);
    assert_eq!(edge["note"]["segments"][0]["text"], "terminal");
    Ok(())
}

#[test]
fn notification_budget_is_event_plus_direct_target_and_late_arrival_wins() -> Test {
    let terminal = event(1, 10, 1, "terminal", vec![])?;
    let reaction = act(2, 11, 7, "⭐", &terminal)?;
    let reply = event(
        3,
        12,
        1,
        "answer",
        vec![
            vec!["e".into(), reaction.id.clone(), "".into(), "reply".into()],
            vec!["p".into(), reaction.pubkey.clone()],
        ],
    )?;
    let mut engine = Engine::new();
    put(&mut engine, &[&terminal, &reply]);
    let initial = project(&mut engine, news(&reaction.pubkey), &reply.id)?;
    assert_eq!(initial["note"]["eventContext"][0]["state"], "loading");
    put(&mut engine, &[&reaction]);
    let settled = project(&mut engine, news(&reaction.pubkey), &reply.id)?;
    let edge = &settled["source"]["eventContext"][0];
    assert_eq!(edge["id"], reaction.id);
    assert_eq!(edge["note"]["selfAct"]["id"], reaction.id);
    assert_eq!(
        edge["note"]["eventContext"][0],
        json!({"id":terminal.id,"relation":"reaction","state":"cut"})
    );
    Ok(())
}

#[test]
fn legacy_kind_six_reposts_do_not_collapse_twice() -> Test {
    let note = event(1, 10, 1, "terminal", vec![])?;
    let inner = act(2, 11, 6, "", &note)?;
    let outer = act(3, 12, 6, "", &inner)?;
    let mut engine = Engine::new();
    put(&mut engine, &[&note, &inner, &outer]);
    let projected = project(&mut engine, json!({"source":"global"}), &inner.id)?;
    assert_eq!(projected["id"], inner.id);
    assert_eq!(projected["selfAct"]["id"], inner.id);
    assert_eq!(projected["eventContext"][0]["id"], note.id);
    Ok(())
}

#[test]
fn profile_activity_tree_is_rooted_in_selected_act() -> Test {
    let note = event(1, 10, 1, "terminal", vec![])?;
    let reaction = act(2, 11, 7, "⭐", &note)?;
    let repost = act(3, 12, 16, "", &reaction)?;
    let mut engine = Engine::new();
    put(&mut engine, &[&note, &reaction, &repost]);
    let projected = project(
        &mut engine,
        profile(&repost.pubkey, &repost.pubkey, "reposts"),
        &note.id,
    )?;
    assert_eq!(projected["eventContextRoot"], repost.id);
    assert_eq!(
        projected["eventContext"][0]["note"]["selfAct"]["id"],
        reaction.id
    );
    assert_eq!(
        projected["eventContext"][0]["note"]["eventContext"][0]["id"],
        note.id
    );
    Ok(())
}

#[test]
fn following_window_keeps_the_repost_and_its_direct_reaction_distinct() -> Test {
    let terminal = event(1, 10, 1, "terminal", vec![])?;
    let reaction = act(2, 11, 7, "⭐", &terminal)?;
    let repost = act(3, 12, 16, "", &reaction)?;
    let follow = event(4, 9, 3, "", vec![vec!["p".into(), repost.pubkey.clone()]])?;
    let mut engine = Engine::new();
    put(&mut engine, &[&terminal, &reaction, &repost, &follow]);
    let request: Request = serde_json::from_value(json!({
        "kind":"following", "account":follow.pubkey,
        "window":{"anchor":"top","before":0,"after":1}
    }))?;
    let answer = engine.ask_activity(1, "context".into(), request, 100_000);
    let [row] = answer.rows.as_slice() else {
        return Err("expected one following group".into());
    };
    assert!(answer.window.is_some());
    assert_eq!(row["key"], terminal.id);
    assert_eq!(row["acts"][0]["id"], repost.id);
    assert_eq!(row["eventContextRoot"], repost.id);
    let edge = &row["eventContext"][0];
    assert_eq!(edge["id"], reaction.id);
    assert_eq!(edge["relation"], "repost");
    assert_eq!(edge["state"], "ok");
    assert_eq!(edge["note"]["selfAct"]["id"], reaction.id);
    assert_eq!(
        edge["note"]["eventContext"][0],
        json!({"id":terminal.id,"relation":"reaction","state":"cut"})
    );
    Ok(())
}

#[test]
fn cycle_guard_is_explicit_even_for_synthetic_store_corruption() -> Test {
    // A cryptographic fixed-point is not a legitimate signed fixture.
    // Deliberately corrupt the already trusted in-memory fixture to exercise the guard.
    let mut a = event(1, 10, 1, "cycle", vec![])?;
    a.tags.push(vec!["q".into(), a.id.clone()]);
    let mut engine = Engine::new();
    put(&mut engine, &[&a]);
    let projected = project(&mut engine, json!({"source":"global"}), &a.id)?;
    assert_eq!(
        projected["eventContext"][0],
        json!({"id":a.id,"relation":"quote","state":"cycle"})
    );
    Ok(())
}
