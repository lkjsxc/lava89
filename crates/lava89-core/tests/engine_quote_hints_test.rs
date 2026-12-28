//! A quoted post the reader's own relays do not have is asked of the relays the quote names (owner Post 436003).
mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{Engine, network::Effect, protocol::Input, wire::Session};
use lava89_protocol::{EventPointer, NostrEvent, encode_nevent};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

const NAMED: &str = "wss://named.test/";
const AUTHORS: &str = "wss://authors.test/";

/// Relays that answer every read from what they hold.
#[derive(Default)]
struct World {
    held: BTreeMap<&'static str, Vec<NostrEvent>>,
    dead: BTreeSet<&'static str>,
    connected: BTreeSet<String>,
    asked: Vec<(String, String)>,
    states: Vec<String>,
}
impl World {
    fn run(&mut self, session: &mut Session, engine: &mut Engine, key: &str, id: &str) -> Test {
        for now in (60_000..85_000).step_by(100) {
            engine.tick(now);
            for effect in engine.network.drain_effects() {
                match effect {
                    Effect::Connect(url) => {
                        if self.dead.contains(url.as_str()) {
                            engine.network.disconnected(&url, now);
                        } else {
                            engine.network.connected(&url, now);
                        }
                        self.connected.insert(url);
                    }
                    Effect::Send(url, text) => self.answer(engine, &url, &text, id, now)?,
                    Effect::Inspect(url) => engine.network.relay_information(&url, "{}"),
                    Effect::Disconnect(_) => {}
                }
            }
            for message in output(session, engine)? {
                if let Ok(row) = row(&[message], key)
                    && let Some(state) = row["quotes"][0]["state"].as_str()
                    && self.states.last().is_none_or(|last| last != state)
                {
                    self.states.push(state.to_owned());
                }
            }
        }
        Ok(())
    }
    fn answer(&mut self, engine: &mut Engine, url: &str, text: &str, id: &str, now: u64) -> Test {
        let frame: Value = serde_json::from_str(text)?;
        if frame[0] != "REQ" {
            return Ok(());
        }
        let asks = frame
            .as_array()
            .into_iter()
            .flatten()
            .skip(2)
            .filter_map(|f| f["ids"].as_array())
            .flatten()
            .any(|wanted| wanted == id);
        if asks {
            self.asked.push((url.to_owned(), id.to_owned()));
            for event in self.held.get(url).into_iter().flatten() {
                let message = json!(["EVENT", frame[1], event]).to_string();
                if let Some(received) = engine.network.message(url, &message, now) {
                    engine.enqueue(url.to_owned(), received);
                }
            }
        }
        let end = json!(["EOSE", frame[1]]).to_string();
        engine.network.message(url, &end, now);
        Ok(())
    }
    fn asks(&self, url: &str) -> usize {
        self.asked.iter().filter(|(relay, _)| relay == url).count()
    }
}

fn quoting(quoted: &NostrEvent) -> Test<NostrEvent> {
    let nevent = encode_nevent(&EventPointer {
        id: quoted.id.clone(),
        relays: Some(vec![NAMED.into()]),
        author: Some(quoted.pubkey.clone()),
        kind: Some(1),
    })
    .map_err(|_| "fixture nevent encoding failed")?;
    event(
        2,
        50_000,
        1,
        &format!("made an account\nnostr:{nevent}"),
        vec![vec!["q".into(), quoted.id.clone(), NAMED.into()]],
    )
}

fn open(engine: &mut Engine, session: &mut Session, note: &NostrEvent) -> Test {
    engine.input(
        Input::Configure {
            relays: vec![RELAY.into()],
        },
        60_000,
    );
    let query = profile(&note.pubkey, &note.pubkey, "posts");
    let open = json!({"t":"open","sub":"person","query":query});
    input(session, engine, open, 60_000)
}

#[test]
fn a_quote_missing_on_the_readers_relays_is_found_where_the_quote_says() -> Test {
    let quoted = event(3, 40_000, 1, "hello", vec![])?;
    let note = quoting(&quoted)?;
    let (mut engine, mut session) = (Engine::new(), Session::default());
    put(&mut engine, &[&note]);
    open(&mut engine, &mut session, &note)?;
    let mut world = World::default();
    world.held.insert(NAMED, vec![quoted.clone()]);
    world.run(&mut session, &mut engine, &note.id, &quoted.id)?;
    assert!(engine.store.get(&quoted.id).is_some(), "{:?}", world.asked);
    assert_eq!(world.states, ["loading", "ok"], "no false end in between");
    assert_eq!(world.asked[0].0, RELAY, "the reader's own relay goes first");
    assert_eq!(world.asks(NAMED), 1);
    assert!(
        !engine.network.relays.contains_key(NAMED),
        "the borrowed relay is let go"
    );
    Ok(())
}

#[test]
fn a_quote_on_the_readers_relay_opens_no_other() -> Test {
    let quoted = event(3, 40_000, 1, "hello", vec![])?;
    let note = quoting(&quoted)?;
    let (mut engine, mut session) = (Engine::new(), Session::default());
    put(&mut engine, &[&note]);
    open(&mut engine, &mut session, &note)?;
    let mut world = World::default();
    world.held.insert(RELAY, vec![quoted.clone()]);
    world.run(&mut session, &mut engine, &note.id, &quoted.id)?;
    assert!(engine.store.get(&quoted.id).is_some());
    assert!(!world.connected.contains(NAMED));
    Ok(())
}

#[test]
fn a_quote_that_is_gone_ends_as_missing_after_one_question_each() -> Test {
    let quoted = event(3, 40_000, 1, "hello", vec![])?;
    let note = quoting(&quoted)?;
    let list = vec![vec!["r".into(), AUTHORS.into(), "write".into()]];
    let writes = event(3, 30_000, 10002, "", list)?;
    let (mut engine, mut session) = (Engine::new(), Session::default());
    put(&mut engine, &[&note, &writes]);
    open(&mut engine, &mut session, &note)?;
    let mut world = World::default();
    world.run(&mut session, &mut engine, &note.id, &quoted.id)?;
    assert_eq!(world.states, ["loading", "missing"]);
    for url in [RELAY, NAMED, AUTHORS] {
        assert_eq!(world.asks(url), 1, "{url}: {:?}", world.asked);
    }
    Ok(())
}

#[test]
fn a_dead_named_relay_ends_the_wait() -> Test {
    let quoted = event(3, 40_000, 1, "hello", vec![])?;
    let note = quoting(&quoted)?;
    let (mut engine, mut session) = (Engine::new(), Session::default());
    put(&mut engine, &[&note]);
    open(&mut engine, &mut session, &note)?;
    let mut world = World {
        dead: BTreeSet::from([NAMED]),
        ..World::default()
    };
    world.run(&mut session, &mut engine, &note.id, &quoted.id)?;
    assert_eq!(world.states, ["loading", "error"]);
    Ok(())
}

/// Whoever writes a quote picks its relays, so such a relay must not get a signature that names the reader.
#[test]
fn a_named_relay_cannot_make_the_reader_sign_in() -> Test {
    let quoted = event(3, 40_000, 1, "hello", vec![])?;
    let note = quoting(&quoted)?;
    let (mut engine, mut session) = (Engine::new(), Session::default());
    put(&mut engine, &[&note]);
    open(&mut engine, &mut session, &note)?;
    let reader = note.pubkey.clone();
    let mut refused = false;
    for now in (60_000..70_000).step_by(100) {
        engine.tick(now);
        for effect in engine.network.drain_effects() {
            match effect {
                Effect::Connect(url) => engine.network.connected(&url, now),
                Effect::Inspect(url) => engine.network.relay_information(&url, "{}"),
                Effect::Send(url, text) => {
                    let frame: Value = serde_json::from_str(&text)?;
                    if frame[0] != "REQ" {
                        continue;
                    }
                    let reply = if url == NAMED {
                        refused = true;
                        let challenge = json!(["AUTH", "who are you"]).to_string();
                        engine.network.message(&url, &challenge, now);
                        json!(["CLOSED", frame[1], "auth-required: sign in"])
                    } else {
                        json!(["EOSE", frame[1]])
                    };
                    engine.network.message(&url, &reply.to_string(), now);
                }
                Effect::Disconnect(_) => {}
            }
        }
        let job = engine
            .network
            .next_auth(std::slice::from_ref(&reader), Some(&reader), now);
        assert!(job.is_none(), "signed in for a quote at {now}");
    }
    assert!(refused, "the named relay was asked");
    Ok(())
}
