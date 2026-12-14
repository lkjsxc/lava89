mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{Engine, activity_data::Request, wire::Session};
use serde_json::{Value, json};

fn ask(e: &mut Engine, query: Value) -> Test<lava89_core::engine::activity_data::Answer> {
    let request: Request = serde_json::from_value(query)?;
    Ok(e.ask_activity(1, "fixture".into(), request, 100_000))
}
#[test]
fn reactors_group_url_identity_counts_and_page_members() -> Test {
    let mut e = Engine::new();
    let note = event(1, 1, 1, "target", vec![])?;
    let old = act(2, 2, 7, "+", &note)?;
    let new = act(2, 3, 7, "+", &note)?;
    let other = act(3, 4, 7, "+", &note)?;
    let custom = |seed, at, url: &str| {
        event(
            seed,
            at,
            7,
            ":cat:",
            vec![
                vec!["e".into(), note.id.clone()],
                vec!["emoji".into(), "cat".into(), url.into()],
            ],
        )
    };
    let a = custom(2, 5, "https://emoji.test/a")?;
    let b = custom(3, 6, "https://emoji.test/b")?;
    let ancestor = event(
        4,
        7,
        7,
        "+",
        vec![
            vec!["e".into(), note.id.clone()],
            vec!["e".into(), a.id.clone()],
        ],
    )?;
    put(&mut e, &[&note, &old, &new, &other, &a, &b, &ancestor]);
    let result = ask(&mut e, json!({"kind":"reactors","id":note.id,"limit":2}))?;
    assert_eq!(result.next, Some(2));
    assert_eq!(result.rows.len(), 2);
    assert_eq!(result.rows[0]["emoji"]["url"], "https://emoji.test/b");
    assert_eq!(result.rows[1]["emoji"]["url"], "https://emoji.test/a");
    let result = ask(
        &mut e,
        json!({"kind":"reactors","id":note.id,"offset":2,"limit":2}),
    )?;
    assert_eq!(result.next, None);
    assert_eq!(result.rows.len(), 1);
    assert_eq!(
        result.rows[0]["actors"][0]["author"]["pubkey"],
        other.pubkey
    );
    assert_eq!(result.rows[0]["actors"][1]["author"]["pubkey"], new.pubkey);
    assert_eq!(result.rows[0]["actors"][1]["count"], 2);
    assert_eq!(result.rows[0]["actors"][1]["content"], "+");
    Ok(())
}
#[test]
fn following_newest_distinct_actors_pages_and_missing_reference() -> Test {
    let mut e = Engine::new();
    let owner = event(1, 1, 1, "owner", vec![])?;
    let target = event(4, 2, 1, "full target", vec![])?;
    let first = act(2, 3, 7, "+", &target)?;
    let newest = act(2, 6, 6, "", &target)?;
    let other = event(3, 5, 1, "quote", vec![vec!["q".into(), target.id.clone()]])?;
    let reply = event(
        3,
        7,
        1,
        "reply",
        vec![vec!["e".into(), "a".repeat(64), "".into(), "reply".into()]],
    )?;
    let unfollowed = act(5, 8, 7, "+", &target)?;
    let follow = event(
        1,
        9,
        3,
        "",
        vec![
            vec!["p".into(), first.pubkey.clone()],
            vec!["p".into(), other.pubkey.clone()],
        ],
    )?;
    put(
        &mut e,
        &[
            &owner,
            &target,
            &first,
            &newest,
            &other,
            &reply,
            &unfollowed,
            &follow,
        ],
    );
    let result = ask(
        &mut e,
        json!({"kind":"following","account":owner.pubkey,"limit":1}),
    )?;
    assert_eq!(result.next, Some(1));
    assert_eq!(result.rows[0]["id"], "a".repeat(64));
    assert_eq!(result.rows[0]["type"], "reply");
    assert!(result.rows[0].get("note").is_none());
    assert_eq!(result.rows[0]["source"]["id"], reply.id);
    let result = ask(
        &mut e,
        json!({"kind":"following","account":owner.pubkey,"offset":1,"limit":1}),
    )?;
    assert_eq!(result.next, None);
    let row = &result.rows[0];
    assert_eq!(row["id"], target.id);
    assert_eq!(row["actor"]["pubkey"], newest.pubkey);
    assert_eq!(row["others"], 1);
    assert_eq!(row["type"], "repost");
    assert_eq!(row["note"]["id"], target.id);
    assert!(row.get("source").is_none());
    Ok(())
}
#[test]
fn notification_full_source_and_missing_parent() -> Test {
    let mut e = Engine::new();
    let note = event(1, 1, 1, &"full body ".repeat(40), vec![])?;
    let reaction = act(2, 2, 7, "+", &note)?;
    let reply = event(
        3,
        3,
        1,
        "reply body",
        vec![
            vec!["e".into(), note.id.clone(), "".into(), "reply".into()],
            vec!["p".into(), note.pubkey.clone()],
        ],
    )?;
    let quote = event(
        4,
        4,
        1,
        "quote body",
        vec![
            vec!["q".into(), "a".repeat(64)],
            vec!["p".into(), note.pubkey.clone()],
        ],
    )?;
    put(&mut e, &[&note, &reaction, &reply, &quote]);
    let mut session = Session::default();
    open(&mut session, &mut e, "news", news(&note.pubkey), 100_000)?;
    let all = output(&mut session, &mut e)?;
    let reaction = row(&all, &format!("notification:reaction:{}:❤️", note.id))?;
    assert_eq!(reaction["source"]["id"], note.id);
    assert!(
        reaction["source"]["segments"][0]["text"]
            .as_str()
            .is_some_and(|s| s.len() > 160)
    );
    let reply_row = row(&all, &reply.id)?;
    assert_eq!(reply_row["source"]["id"], reply.id);
    assert_eq!(reply_row["reference"]["note"]["id"], note.id);
    let quote_row = row(&all, &quote.id)?;
    assert_eq!(quote_row["source"]["id"], quote.id);
    assert_eq!(quote_row["reference"]["id"], "a".repeat(64));
    assert!(quote_row["reference"].get("note").is_none());
    Ok(())
}
#[test]
fn relay_read_is_shared_limited_and_closed() -> Test {
    let mut e = Engine::new();
    e.network.configure(vec![RELAY.into()], 100_000);
    let note = event(1, 1, 1, "target", vec![])?;
    let reaction = act(2, 2, 7, "+", &note)?;
    let request = json!({"kind":"reactors","id":note.id,"fetch":true});
    let first = ask(&mut e, request.clone())?;
    assert!(first.rows.is_empty() && first.pending);
    e.network.connected(RELAY, 100_001);
    e.tick(100_002);
    let reqs = frame_requests(&mut e)?;
    assert_eq!(reqs.len(), 1, "{reqs:?}");
    let req = &reqs[0];
    assert_eq!(req[2]["kinds"], json!([7]));
    assert_eq!(req[2]["#e"], json!([note.id]));
    assert_eq!(req[2]["limit"], 200);
    if let Some(received) = e.network.message(
        RELAY,
        &json!(["EVENT", req[1], reaction]).to_string(),
        100_003,
    ) {
        e.enqueue(RELAY.into(), received);
    }
    e.network
        .message(RELAY, &json!(["EOSE", req[1]]).to_string(), 100_004);
    e.tick(100_005);
    let results = e.drain_activity();
    assert_eq!(results.len(), 1);
    assert_eq!(
        results[0].rows[0]["actors"][0]["author"]["pubkey"],
        reaction.pubkey
    );
    assert!(frames(&mut e)?.iter().any(|f| f[0] == "CLOSE"));
    assert!(!ask(&mut e, request)?.pending);
    Ok(())
}

#[test]
fn following_cursor_ties_and_late_older_actor_share_window_group() -> Test {
    let mut e = Engine::new();
    let owner = event(1, 1, 1, "owner", vec![])?;
    let a = event(4, 2, 1, "a", vec![])?;
    let b = event(4, 3, 1, "b", vec![])?;
    let ra = act(2, 90, 7, "+", &a)?;
    let rb = act(2, 90, 7, "+", &b)?;
    let other = act(3, 4, 7, "+", &a)?;
    let follow = event(
        1,
        2,
        3,
        "",
        vec![
            vec!["p".into(), ra.pubkey.clone()],
            vec!["p".into(), other.pubkey.clone()],
        ],
    )?;
    put(&mut e, &[&owner, &a, &b, &ra, &rb, &follow]);
    let first = ask(
        &mut e,
        json!({"kind":"following","account":owner.pubkey,"cursor":{"at":100000,"key":""},"limit":1}),
    )?;
    let cursor = first.cursor.ok_or("second tied row")?;
    let second = ask(
        &mut e,
        json!({"kind":"following","account":owner.pubkey,"cursor":cursor,"limit":1}),
    )?;
    assert_eq!(second.rows.len(), 1);
    assert_ne!(first.rows[0]["key"], second.rows[0]["key"]);
    assert_eq!(first.rows[0]["at"], second.rows[0]["at"]);
    put(&mut e, &[&other]);
    let window = ask(
        &mut e,
        json!({"kind":"following","account":owner.pubkey,
            "window":{"anchor":{"month":0,"offset":usize::from(first.rows[0]["key"] != a.id)},"before":0,"after":1}}),
    )?;
    assert_eq!(window.rows.len(), 1);
    assert_eq!(window.rows[0]["others"], 1);
    assert_eq!(window.rows[0]["actors"].as_array().map(Vec::len), Some(2));
    let timeline = &window.window.ok_or("window")?["timeline"];
    assert_eq!(timeline["months"][0]["count"], 2);
    assert_eq!(timeline["anchor"], window.rows[0]["key"]);
    Ok(())
}
