//! A relay answers for a poll with its newest votes alone, at most 200: which ones are asked for decides the result.
mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{Engine, network::Effect, protocol::Input, wire::Session};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

const NAMED: &str = "wss://named.test/";
const NOW: u64 = 2_000_000;

fn tag(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| (*part).to_owned()).collect()
}

fn poll(extra: &[&str]) -> Test<NostrEvent> {
    let mut tags = vec![
        tag(&["option", "a", "Tea"]),
        tag(&["option", "b", "Coffee"]),
        tag(&["relay", NAMED]),
    ];
    if !extra.is_empty() {
        tags.push(tag(extra));
    }
    event(2, 100, 1068, "Which one?", tags)
}

fn vote(seed: u64, at: u64, poll: &NostrEvent, chosen: &str) -> Test<NostrEvent> {
    let tags = vec![tag(&["e", &poll.id]), tag(&["response", chosen])];
    event(seed, at, 1018, "", tags)
}

/// What a relay holding `votes`, newest first, sends for one filter.
fn answer<'a>(votes: &'a [NostrEvent], filter: &Value) -> Vec<&'a NostrEvent> {
    if filter["kinds"] != json!([1018]) {
        return Vec::new();
    }
    let authors = filter["authors"].as_array();
    votes
        .iter()
        .filter(|vote| authors.is_none_or(|keys| keys.contains(&json!(vote.pubkey))))
        .filter(|vote| {
            filter["until"]
                .as_u64()
                .is_none_or(|end| vote.created_at <= end)
        })
        .take(filter["limit"].as_u64().unwrap_or(200) as usize)
        .collect()
}

/// Opens the poll as `me` with nothing else held. The relay it names has every vote, the reader's own has none.
fn read(poll: &NostrEvent, me: &str, mut votes: Vec<NostrEvent>) -> Test<Value> {
    votes.sort_by_key(|vote| std::cmp::Reverse(vote.created_at));
    let (mut engine, mut session) = (Engine::new(), Session::default());
    put(&mut engine, &[poll]);
    let relays = vec![RELAY.into()];
    engine.input(Input::Configure { relays }, NOW);
    let query = json!({"source":"thread","id":poll.id,"account":me});
    open(&mut session, &mut engine, "poll", query, NOW)?;
    let mut last = Value::Null;
    for now in (NOW..NOW + 20_000).step_by(100) {
        engine.tick(now);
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
                    let filters = frame.as_array().map_or(&[][..], |frame| &frame[2..]);
                    if url == NAMED {
                        assert!(filters.iter().all(|f| f["authors"].is_null()));
                    }
                    let held = if url == NAMED { &votes[..] } else { &[] };
                    for vote in filters.iter().flat_map(|filter| answer(held, filter)) {
                        let sent = json!(["EVENT", frame[1], vote]).to_string();
                        if let Some(event) = engine.network.message(&url, &sent, now) {
                            engine.enqueue(url.clone(), event);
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
    Ok(last)
}

#[test]
fn votes_after_the_end_do_not_push_out_the_ones_that_count() -> Test {
    let poll = poll(&["endsAt", "500"])?;
    let me = event(1, 1, 1, "", vec![])?.pubkey;
    let mut votes = vec![
        vote(3, 200, &poll, "a")?,
        vote(4, 300, &poll, "a")?,
        vote(5, 400, &poll, "b")?,
    ];
    for late in 0..200 {
        votes.push(vote(10 + late, 501 + late, &poll, "b")?);
    }
    let shown = read(&poll, &me, votes)?;
    assert_eq!(shown["voters"], 3);
    assert_eq!(shown["options"][0]["votes"], 2);
    assert_eq!(shown["options"][1]["votes"], 1);
    assert_eq!(shown["read"], "yes");
    Ok(())
}

#[test]
fn the_readers_own_vote_is_found_behind_a_full_answer() -> Test {
    let poll = poll(&[])?;
    let mine = vote(1, 150, &poll, "b")?;
    let me = mine.pubkey.clone();
    let mut votes = vec![mine];
    for other in 0..200 {
        votes.push(vote(10 + other, 200 + other, &poll, "a")?);
    }
    let shown = read(&poll, &me, votes)?;
    assert_eq!(shown["read"], "partial");
    assert_eq!(shown["options"][1]["mine"], true);
    assert_eq!(shown["voters"], 201);
    Ok(())
}
