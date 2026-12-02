mod engine_acts_support;
mod engine_review_support;
use engine_acts_support::*;
use engine_review_support::frames;
use lava89_core::engine::{
    Engine,
    activity_data::{Answer, Request},
};
use serde_json::{Value, json};

fn ask(e: &mut Engine, query: Value) -> Test<Answer> {
    let request: Request = serde_json::from_value(query)?;
    Ok(e.ask_activity(1, "fixture".into(), request, 100_000))
}

#[test]
fn newest_distinct_authors_exact_act_and_paging() -> Test {
    let mut e = Engine::new();
    let note = event(1, 1, 1, "target", vec![])?;
    let old = act(2, 2, 6, "", &note)?;
    let newer = act(2, 5, 16, "", &note)?;
    let other = act(3, 4, 6, "", &note)?;
    let third = act(4, 3, 6, "", &note)?;
    let reaction = act(5, 6, 7, "+", &note)?;
    let on_repost = act(6, 7, 7, "+", &newer)?;
    let nested = act(7, 8, 16, "", &newer)?;
    let ancestor = event(
        8,
        9,
        6,
        "",
        vec![
            vec!["e".into(), note.id.clone()],
            vec!["e".into(), "b".repeat(64)],
        ],
    )?;
    put(
        &mut e,
        &[
            &note, &old, &newer, &other, &third, &reaction, &on_repost, &nested, &ancestor,
        ],
    );
    let result = ask(
        &mut e,
        json!({"kind":"reposters","id":note.id,"limit":2,"account":newer.pubkey}),
    )?;
    assert_eq!(result.next, Some(2));
    assert_eq!(result.rows.len(), 2);
    assert!(!result.pending);
    let row = &result.rows[0];
    assert_eq!(row["kind"], "reposters");
    assert_eq!(row["key"], newer.pubkey);
    assert_eq!(row["author"]["pubkey"], newer.pubkey);
    assert_eq!(row["at"], 5000);
    assert_eq!(row["act"]["id"], newer.id);
    assert_eq!(row["act"]["eventKind"], 16);
    assert_eq!(row["act"]["type"], "repost");
    assert_eq!(row["act"]["counts"], json!({"reposts":1,"reactions":1}));
    assert_eq!(row["act"]["mine"]["own"], true);
    assert_eq!(result.rows[1]["act"]["id"], other.id);
    assert_eq!(result.rows[1]["act"]["eventKind"], 6);
    let result = ask(
        &mut e,
        json!({"kind":"reposters","id":note.id,"offset":2,"limit":2}),
    )?;
    assert_eq!(result.next, None);
    assert_eq!(result.rows.len(), 1);
    assert_eq!(result.rows[0]["act"]["id"], third.id);
    let empty = ask(&mut e, json!({"kind":"reposters","id":"c".repeat(64)}))?;
    assert!(empty.rows.is_empty() && empty.next.is_none() && !empty.pending);
    let nested_page = ask(&mut e, json!({"kind":"reposters","id":newer.id}))?;
    assert_eq!(nested_page.rows.len(), 1);
    assert_eq!(nested_page.rows[0]["act"]["id"], nested.id);
    Ok(())
}

#[test]
fn ties_and_mutes_are_applied_before_deduplication_and_paging() -> Test {
    let mut e = Engine::new();
    let article = event(
        1,
        1,
        30023,
        "article",
        vec![vec!["d".into(), "article".into()]],
    )?;
    let first = act(2, 2, 16, "", &article)?;
    let second = act(3, 2, 16, "", &article)?;
    let newer = act(2, 3, 16, "", &article)?;
    let muted = act(4, 4, 16, "", &article)?;
    let list = event(
        1,
        5,
        10000,
        "",
        vec![
            vec!["p".into(), muted.pubkey.clone()],
            vec!["e".into(), newer.id.clone()],
        ],
    )?;
    put(&mut e, &[&article, &first, &second, &newer, &muted, &list]);
    let first_page = ask(
        &mut e,
        json!({"kind":"reposters","id":article.id,"account":article.pubkey,"limit":1}),
    )?;
    assert_eq!(first_page.next, Some(1));
    let second_page = ask(
        &mut e,
        json!({"kind":"reposters","id":article.id,"account":article.pubkey,"offset":1,"limit":1}),
    )?;
    assert_eq!(second_page.next, None);
    let mut expected = vec![first.id.clone(), second.id.clone()];
    expected.sort_by(|a, b| b.cmp(a));
    assert_eq!(first_page.rows[0]["act"]["id"], expected[0]);
    assert_eq!(second_page.rows[0]["act"]["id"], expected[1]);
    let visitor = ask(&mut e, json!({"kind":"reposters","id":article.id}))?;
    assert_eq!(visitor.rows.len(), 3);
    assert_eq!(visitor.rows[0]["act"]["id"], muted.id);
    assert_eq!(visitor.rows[1]["act"]["id"], newer.id);
    Ok(())
}

#[test]
fn finite_read_requests_both_kinds_then_settles_and_reuses_cache() -> Test {
    let mut e = Engine::new();
    e.network.configure(vec![RELAY.into()], 100_000);
    let note = event(1, 1, 1, "target", vec![])?;
    let repost = act(2, 2, 6, "", &note)?;
    let request = json!({"kind":"reposters","id":note.id,"fetch":true});
    let first = ask(&mut e, request.clone())?;
    assert!(first.rows.is_empty() && first.pending);
    e.network.connected(RELAY, 100_001);
    e.tick(100_002);
    let reqs = frames(&mut e)
        .into_iter()
        .filter(|f| f[0] == "REQ")
        .collect::<Vec<_>>();
    assert_eq!(reqs.len(), 1, "{reqs:?}");
    let req = &reqs[0];
    assert_eq!(req[2]["kinds"], json!([6, 16]));
    assert_eq!(req[2]["#e"], json!([note.id]));
    assert_eq!(req[2]["limit"], 200);
    if let Some(received) = e.network.message(
        RELAY,
        &json!(["EVENT", req[1], repost]).to_string(),
        100_003,
    ) {
        e.enqueue(RELAY.into(), received);
    }
    e.network
        .message(RELAY, &json!(["EOSE", req[1]]).to_string(), 100_004);
    e.tick(100_005);
    let results = e.drain_activity();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].rows[0]["act"]["id"], repost.id);
    assert!(!results[0].pending);
    assert!(frames(&mut e).iter().any(|f| f[0] == "CLOSE"));
    let cached = ask(&mut e, request)?;
    assert!(!cached.pending);
    assert_eq!(cached.rows[0]["act"]["id"], repost.id);
    Ok(())
}
