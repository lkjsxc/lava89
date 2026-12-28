//! The reader's own vote on a NIP-88 poll: what is signed, where it is sent, and when it counts.
mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{
    Engine,
    network::Effect,
    protocol::{Input, Output},
    wire::Session,
};
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};
use serde_json::{Value, json};

const NAMED: &str = "wss://named.test/";
const NOW: u64 = 200_000;

fn tag(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| (*part).to_owned()).collect()
}

fn poll(extra: &[&[&str]]) -> Test<NostrEvent> {
    let mut tags = vec![
        tag(&["option", "a", "Tea"]),
        tag(&["option", "b", "Coffee"]),
    ];
    tags.extend(extra.iter().map(|parts| tag(parts)));
    event(2, 100, 1068, "Which one?", tags)
}

fn vote(seed: u64, at: u64, poll: &NostrEvent, chosen: &str) -> Test<NostrEvent> {
    let tags = vec![tag(&["e", &poll.id]), tag(&["response", chosen])];
    event(seed, at, 1018, "", tags)
}

/// Press an option: the event to sign, or the code of the refusal.
fn press(
    engine: &mut Engine,
    session: &mut Session,
    id: &str,
    options: &[&str],
    now: u64,
) -> Test<Result<UnsignedNostrEvent, String>> {
    let me = event(1, 1, 1, "", vec![])?.pubkey;
    let what = json!({"k":"vote","id":id,"options":options});
    let action = json!({"a":"publish","as":me,"what":what});
    let act = json!({"t":"act","req":"v","action":action});
    input(session, engine, act, now)?;
    let answer = engine.drain().into_iter().find_map(|output| match output {
        Output::Sign { event, .. } => Some(Ok(event)),
        Output::Error { code, .. } => Some(Err(code)),
        _ => None,
    });
    answer.ok_or_else(|| "neither signed nor refused".into())
}

fn asked(
    events: &[&NostrEvent],
    poll: &NostrEvent,
    options: &[&str],
) -> Test<Result<UnsignedNostrEvent, String>> {
    let mut engine = Engine::new();
    put(&mut engine, events);
    press(&mut engine, &mut Session::default(), &poll.id, options, NOW)
}

#[test]
fn a_vote_names_the_poll_and_the_choice_alone() -> Test {
    let one = poll(&[])?;
    let signed = asked(&[&one], &one, &["b"])??;
    assert_eq!((signed.kind, signed.created_at), (1018, 200));
    assert_eq!(signed.content, "");
    assert_eq!(signed.tags, [tag(&["e", &one.id]), tag(&["response", "b"])]);
    let many = poll(&[&["polltype", "multiplechoice"]])?;
    let signed = asked(&[&many], &many, &["b", "a", "b"])??;
    let both = [tag(&["response", "b"]), tag(&["response", "a"])];
    assert_eq!(signed.tags[1..], both);
    Ok(())
}

#[test]
fn what_would_not_count_is_refused_before_signing() -> Test {
    let one = poll(&[])?;
    for options in [&[][..], &["zz"], &["a", "b"], &["a", "zz"]] {
        assert_eq!(asked(&[&one], &one, options)?, Err("rejected".into()));
    }
    let note = event(2, 100, 1, "no poll", vec![])?;
    assert_eq!(asked(&[&note], &note, &["a"])?, Err("rejected".into()));
    let over = poll(&[&["endsAt", "199"]])?;
    assert_eq!(asked(&[&over], &over, &["a"])?, Err("poll-ended".into()));
    let last = poll(&[&["endsAt", "200"]])?;
    assert!(asked(&[&last], &last, &["a"])?.is_ok());
    Ok(())
}

/// Two votes of one second would leave the winner to chance, and a clock behind would lose the new one.
#[test]
fn a_changed_vote_is_dated_after_the_last_one() -> Test {
    let one = poll(&[&["endsAt", "400"]])?;
    let (mine, late) = (vote(1, 300, &one, "a")?, vote(1, 900, &one, "a")?);
    let other = vote(3, 350, &one, "a")?;
    let signed = asked(&[&one, &mine, &late, &other], &one, &["b"])??;
    assert_eq!(signed.created_at, 301);
    Ok(())
}

#[test]
fn a_vote_goes_where_the_poll_asks_and_counts_once_accepted() -> Test {
    let one = poll(&[&["relay", NAMED]])?;
    let me = event(1, 1, 1, "", vec![])?.pubkey;
    voted_in(&one, json!({"source":"thread","id":one.id,"account":me}))?;
    voted_in(&one, json!({"source":"global","account":me}))
}

fn voted_in(one: &NostrEvent, query: Value) -> Test {
    let (mut engine, mut session) = (Engine::new(), Session::default());
    put(&mut engine, &[one]);
    let relays = vec![RELAY.into()];
    engine.input(Input::Configure { relays }, NOW);
    open(&mut session, &mut engine, "poll", query, NOW)?;
    let before = row(&output(&mut session, &mut engine)?, &one.id)?;
    assert_eq!(before["poll"]["voters"], 0);
    let unsigned = press(&mut engine, &mut session, &one.id, &["b"], NOW)??;
    let signed = event(1, unsigned.created_at, 1018, "", unsigned.tags)?;
    let id = signed.id.clone();
    let answer = Input::Signed {
        req: "v".into(),
        event: Some(signed),
        error: None,
    };
    engine.input(answer, NOW);
    let mut sent = std::collections::BTreeSet::new();
    let mut counted = Value::Null;
    for now in (NOW..NOW + 5_000).step_by(100) {
        engine.tick(now);
        for effect in engine.network.drain_effects() {
            match effect {
                Effect::Connect(url) => engine.network.connected(&url, now),
                Effect::Inspect(url) => engine.network.relay_information(&url, "{}"),
                Effect::Disconnect(_) => {}
                Effect::Send(url, text) => {
                    let frame: Value = serde_json::from_str(&text)?;
                    if frame[0] == "EVENT" && frame[1]["id"] == id.as_str() {
                        assert!(engine.store.get(&id).is_none(), "not before a relay has it");
                        sent.insert(url);
                    }
                }
            }
        }
        if sent.len() == 2 && engine.store.get(&id).is_none() {
            let ok = json!(["OK", id, true, ""]).to_string();
            engine.network.message(NAMED, &ok, now);
        }
        if let Ok(row) = row(&output(&mut session, &mut engine)?, &one.id) {
            counted = row["poll"].clone();
        }
    }
    assert_eq!(sent.into_iter().collect::<Vec<_>>(), [RELAY, NAMED]);
    assert_eq!(counted["voters"], 1);
    assert_eq!(counted["options"][1]["mine"], true);
    Ok(())
}
