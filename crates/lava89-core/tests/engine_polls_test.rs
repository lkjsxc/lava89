//! A NIP-88 poll is an ordinary post with its options and results under it (owner Post 438020).
mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{
    Engine,
    network::Effect,
    protocol::{Input, Output},
    wire::Session,
};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

const NAMED: &str = "wss://named.test/";

fn tag(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| (*part).to_owned()).collect()
}

fn poll(extra: &[&[&str]]) -> Test<NostrEvent> {
    let mut tags = vec![
        tag(&["option", "a", "Tea :leaf:"]),
        tag(&["option", "b", "Coffee"]),
        tag(&["option", "a", "a repeated id"]),
        tag(&["option", "c", " "]),
        tag(&["emoji", "leaf", "https://example.test/leaf.png"]),
    ];
    tags.extend(extra.iter().map(|parts| tag(parts)));
    event(2, 100, 1068, "Which one?", tags)
}

fn vote(seed: u64, at: u64, poll: &NostrEvent, chosen: &[&str]) -> Test<NostrEvent> {
    let mut tags = vec![tag(&["e", &poll.id])];
    tags.extend(chosen.iter().map(|id| tag(&["response", id])));
    event(seed, at, 1018, "", tags)
}

fn shown(events: &[&NostrEvent], query: Value) -> Test<Vec<Value>> {
    let mut engine = Engine::new();
    put(&mut engine, events);
    let mut session = Session::default();
    open(&mut session, &mut engine, "feed", query, 1_000_000)?;
    Ok(rows(&output(&mut session, &mut engine)?))
}

fn votes(poll: &Value) -> Vec<u64> {
    let options = poll["options"].as_array().cloned().unwrap_or_default();
    options.iter().filter_map(|o| o["votes"].as_u64()).collect()
}

#[test]
fn a_poll_is_listed_as_a_post_with_its_options() -> Test {
    let poll = poll(&[&["endsAt", "500"]])?;
    let follows = event(1, 1, 3, "", vec![tag(&["p", &poll.pubkey])])?;
    for query in [
        json!({"source":"home","account":follows.pubkey}),
        json!({"source":"global"}),
        json!({"source":"profile","pubkey":poll.pubkey}),
        json!({"source":"profile","pubkey":poll.pubkey,"reposts":false}),
        json!({"source":"thread","id":poll.id}),
    ] {
        let rows = shown(&[&follows, &poll], query.clone())?;
        let row = rows.iter().find(|row| row["id"] == poll.id);
        let row = row.ok_or_else(|| format!("no poll in {query}"))?;
        assert_eq!(row["segments"][0]["text"], "Which one?");
        assert!(row["face"].is_null(), "a poll is no unknown event");
        let shown = &row["poll"];
        assert_eq!(shown["options"].as_array().map(Vec::len), Some(3));
        assert_eq!(shown["options"][0]["segments"][1]["k"], "emoji");
        assert_eq!(
            shown["options"][2]["segments"][0]["text"], "c",
            "a label is never blank"
        );
        assert_eq!(shown["endsAt"], 500_000);
        assert_eq!(
            (&shown["multiple"], &shown["read"]),
            (&json!(false), &json!("no"))
        );
    }
    Ok(())
}

#[test]
fn each_person_has_one_vote_their_latest_in_time() -> Test {
    let poll = poll(&[&["endsAt", "500"]])?;
    let other = event(2, 100, 1068, "Another", vec![tag(&["option", "a", "A"])])?;
    let me = vote(1, 200, &poll, &["b"])?;
    let events = [
        &poll,
        &other,
        &me,
        &vote(3, 200, &poll, &["a"])?,
        &vote(3, 300, &poll, &["b"])?,      // changed their mind
        &vote(4, 200, &poll, &["a", "b"])?, // only the first response of a single choice
        &vote(4, 501, &poll, &["b"])?,      // after the end
        &vote(5, 200, &poll, &["zz"])?,     // no such option
        &vote(6, 200, &other, &["a"])?,
    ];
    let query = json!({"source":"thread","id":poll.id,"account":me.pubkey});
    let rows = shown(&events, query)?;
    let row = &rows.iter().find(|row| row["id"] == poll.id).ok_or("poll")?["poll"];
    assert_eq!(votes(row), [1, 2, 0]);
    assert_eq!(row["voters"], 3);
    assert_eq!(row["options"][1]["mine"], true);
    assert_eq!(row["options"][0]["mine"], false);
    Ok(())
}

#[test]
fn several_choices_count_once_each() -> Test {
    let poll = poll(&[&["polltype", "multiplechoice"]])?;
    let both = vote(3, 200, &poll, &["b", "a", "b"])?;
    let rows = shown(&[&poll, &both], json!({"source":"thread","id":poll.id}))?;
    let row = &rows.iter().find(|row| row["id"] == poll.id).ok_or("poll")?["poll"];
    assert_eq!(votes(row), [1, 1, 0]);
    assert_eq!(
        (&row["voters"], &row["multiple"]),
        (&json!(1), &json!(true))
    );
    Ok(())
}

/// Voters answer where the poll asks them to, which the reader may not use at all.
/// They come two seconds after another relay had none, when nothing else on the row changes: it must be sent again
/// wherever it stands.
#[test]
fn votes_are_asked_of_the_relays_the_poll_names_and_reach_the_row_on_screen() -> Test {
    let poll = poll(&[&["relay", NAMED], &["relay", "http://not-a-relay.test/"]])?;
    for query in [
        json!({"source":"thread","id":poll.id}),
        json!({"source":"global"}),
        json!({"source":"profile","pubkey":poll.pubkey}),
    ] {
        let (asked, last) = read_votes(&poll, query.clone())?;
        assert_eq!(asked, [RELAY, NAMED], "{query}");
        assert_eq!(votes(&last), [0, 1, 0], "{query}");
        assert_eq!((&last["voters"], &last["read"]), (&json!(1), &json!("yes")));
    }
    Ok(())
}

/// Opens a view of the poll and returns the relays asked for votes and the last poll sent. The reader's relay has
/// no vote and says so at once; the named relay answers two seconds later with one.
fn read_votes(poll: &NostrEvent, query: Value) -> Test<(Vec<String>, Value)> {
    let vote = vote(3, 200, poll, &["b"])?;
    let (mut engine, mut session) = (Engine::new(), Session::default());
    put(&mut engine, &[poll]);
    let relays = vec![RELAY.into()];
    engine.input(Input::Configure { relays }, 60_000);
    open(&mut session, &mut engine, "poll", query, 60_000)?;
    let mut asked = std::collections::BTreeSet::new();
    let (mut last, mut late) = (Value::Null, Vec::new());
    for now in (60_000..75_000).step_by(100) {
        engine.tick(now);
        for (at, sub) in &late {
            if *at == now {
                assert_eq!((&last["voters"], &last["read"]), (&json!(0), &json!("yes")));
                let sent = json!(["EVENT", sub, vote]).to_string();
                let event = engine.network.message(NAMED, &sent, now);
                engine.enqueue(NAMED.into(), event.ok_or("the vote was refused")?);
                let end = json!(["EOSE", sub]).to_string();
                engine.network.message(NAMED, &end, now);
            }
        }
        for effect in engine.network.drain_effects() {
            match effect {
                Effect::Connect(url) => engine.network.connected(&url, now),
                Effect::Inspect(url) => engine.network.relay_information(&url, "{}"),
                Effect::Disconnect(_) => {}
                Effect::Send(url, text) => {
                    let frame: Value = serde_json::from_str(&text)?;
                    if frame[0] != "REQ" {
                        continue;
                    }
                    if frame[2]["kinds"] == json!([1018]) {
                        assert_eq!(frame[2]["#e"], json!([poll.id]));
                        asked.insert(url.clone());
                        if url == NAMED {
                            late.push((now + 2_000, frame[1].clone()));
                            continue;
                        }
                    }
                    let end = json!(["EOSE", frame[1]]).to_string();
                    engine.network.message(&url, &end, now);
                }
            }
        }
        if let Ok(row) = row(&output(&mut session, &mut engine)?, &poll.id) {
            last = row["poll"].clone();
        }
    }
    Ok((asked.into_iter().collect(), last))
}

/// As for a zap (owner Post 434153), an ordinary reply, which every client shows, and it stands under the poll.
#[test]
fn a_poll_is_answered_as_a_note_is() -> Test {
    let poll = poll(&[])?;
    let me = event(1, 1, 3, "", vec![])?;
    let (mut engine, mut session) = (Engine::new(), Session::default());
    put(&mut engine, &[&poll, &me]);
    let what = json!({"k":"note","draft":{"text":"tea","replyTo":poll.id}});
    let action = json!({"a":"publish","as":me.pubkey,"what":what});
    let act = json!({"t":"act","req":"r","action":action});
    input(&mut session, &mut engine, act, 200_000)?;
    let reply = engine.drain().into_iter().find_map(|output| match output {
        Output::Sign { event, .. } => Some(event),
        _ => None,
    });
    let reply = reply.ok_or("no reply to sign")?;
    assert_eq!(reply.kind, 1);
    let signed = event(1, 200, 1, "tea", reply.tags)?;
    let rows = shown(&[&poll, &signed], json!({"source":"thread","id":poll.id}))?;
    let under = rows.iter().find(|row| row["id"] == signed.id);
    assert_eq!(under.ok_or("reply row")?["thread"]["depth"], 1);
    Ok(())
}
