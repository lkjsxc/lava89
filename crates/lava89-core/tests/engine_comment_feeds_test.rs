//! A reply to a zap, or to anything that is not a note, is a NIP-22 comment. It reaches the timelines, Activity and
//! the reply counts as an ordinary reply does (owner Post 433960).
mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{Engine, query, wire::Session};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

fn tag(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| (*part).to_owned()).collect()
}

/// Person 2 answers the zap of a note both as a comment and, for comparison, the note as an ordinary reply.
struct Fixture {
    note: NostrEvent,
    receipt: NostrEvent,
    reply: NostrEvent,
    comment: NostrEvent,
    page: NostrEvent,
    follows: NostrEvent,
}

fn fixture() -> Test<Fixture> {
    let note = event(3, 10, 1, "note", vec![])?;
    let receipt = act(4, 20, 9735, "", &note)?;
    // The first reply in a thread often names its parent as the root alone.
    let root = vec![tag(&["e", &note.id, "", "root"])];
    let reply = event(2, 30, 1, "an ordinary reply", root)?;
    let comment = event(
        2,
        40,
        1111,
        "thanks for the zap #tag",
        vec![
            tag(&["E", &note.id]),
            tag(&["K", "1"]),
            tag(&["P", &note.pubkey]),
            tag(&["e", &receipt.id]),
            tag(&["k", "9735"]),
            tag(&["t", "tag"]),
        ],
    )?;
    let page = event(
        2,
        50,
        1111,
        "about a page",
        vec![
            tag(&["I", "https://example.test/"]),
            tag(&["K", "web"]),
            tag(&["i", "https://example.test/"]),
            tag(&["k", "web"]),
        ],
    )?;
    let follows = event(1, 1, 3, "", vec![tag(&["p", &reply.pubkey])])?;
    Ok(Fixture {
        note,
        receipt,
        reply,
        comment,
        page,
        follows,
    })
}

fn engine(f: &Fixture) -> Engine {
    let mut engine = Engine::new();
    put(
        &mut engine,
        &[
            &f.note, &f.receipt, &f.reply, &f.comment, &f.page, &f.follows,
        ],
    );
    engine
}

fn shown(engine: &mut Engine, query: Value) -> Test<Vec<Value>> {
    let mut session = Session::default();
    open(&mut session, engine, "feed", query, 100_000)?;
    Ok(rows(&output(&mut session, engine)?))
}

fn has(rows: &[Value], event: &NostrEvent) -> bool {
    rows.iter().any(|row| row["id"] == event.id)
}

#[test]
fn a_comment_is_listed_wherever_a_reply_is() -> Test {
    let f = fixture()?;
    let me = f.follows.pubkey.as_str();
    for (query, tagged) in [
        (json!({"source":"home","account":me}), false),
        (json!({"source":"global"}), false),
        (json!({"source":"hashtag","tag":"tag"}), true),
    ] {
        let rows = shown(&mut engine(&f), query.clone())?;
        assert_eq!(has(&rows, &f.reply), !tagged, "{query}");
        assert!(has(&rows, &f.comment), "{query}");
        assert_eq!(has(&rows, &f.page), !tagged, "{query}");
    }
    // "Replies off" hides both kinds of answer.
    let quiet = json!({"source":"home","account":me,"replies":false});
    let rows = shown(&mut engine(&f), quiet)?;
    assert!(!has(&rows, &f.reply) && !has(&rows, &f.comment) && !has(&rows, &f.page));
    Ok(())
}

#[test]
fn activity_says_a_followed_person_answered_a_zap() -> Test {
    let f = fixture()?;
    let mut engine = engine(&f);
    let request = serde_json::from_value(json!({"kind":"following","account":f.follows.pubkey}))?;
    let answer = engine.ask_activity(1, "activity".into(), request, 100_000);
    let of = |id: &str| {
        let text = |row: &&Value| row.to_string().contains(id);
        answer.rows.iter().filter(text).count()
    };
    assert!(of(&f.reply.id) > 0);
    assert!(of(&f.comment.id) > 0);
    assert_eq!(of(&f.page.id), 0, "a page is no event to group under");
    Ok(())
}

#[test]
fn the_answers_to_a_comment_are_asked_for_and_counted() -> Test {
    let f = fixture()?;
    let mut engine = engine(&f);
    engine.input(
        lava89_core::engine::protocol::Input::Configure {
            relays: vec![RELAY.into()],
        },
        100_000,
    );
    let mut session = Session::default();
    let home = json!({"source":"home","account":f.follows.pubkey});
    open(&mut session, &mut engine, "home", home, 100_000)?;
    engine.network.connected(RELAY, 100_001);
    let mut counted = false;
    for step in 1..=20 {
        engine.tick(100_000 + step * 500);
        for frame in frames(&mut engine)?.iter().filter(|f| f[0] == "REQ") {
            let filters = frame.as_array().into_iter().flatten().skip(2);
            counted |= filters.into_iter().any(|filter| {
                let lists = |key: &str, value: Value| {
                    filter[key]
                        .as_array()
                        .is_some_and(|list| list.contains(&value))
                };
                lists("#e", json!(f.comment.id)) && lists("kinds", json!(1111))
            });
            let end = json!(["EOSE", frame[1]]).to_string();
            engine.network.message(RELAY, &end, 100_000 + step * 500);
        }
    }
    assert!(counted);
    let answer = event(
        3,
        60,
        1111,
        "you are welcome",
        vec![
            tag(&["E", &f.note.id]),
            tag(&["K", "1"]),
            tag(&["e", &f.comment.id]),
            tag(&["k", "1111"]),
        ],
    )?;
    put(&mut engine, &[&answer]);
    let query = query::filter(&engine.store, &Default::default());
    assert!(query.kinds.is_some_and(|kinds| kinds.contains(&1111)));
    let mut session = Session::default();
    let home = json!({"source":"home","account":f.follows.pubkey});
    open(&mut session, &mut engine, "again", home, 111_000)?;
    let rows = rows(&output(&mut session, &mut engine)?);
    let row = rows.iter().rfind(|row| row["id"] == f.comment.id);
    assert_eq!(row.ok_or("the comment is listed")?["counts"]["replies"], 1);
    Ok(())
}
