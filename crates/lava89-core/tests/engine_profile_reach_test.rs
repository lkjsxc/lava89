//! What a person's profile lists, and which relays it asks for it.
mod engine_acts_support;
use engine_acts_support::*;
use lava89_core::engine::{Engine, network::Effect, protocol::Input, wire::Session};
use serde_json::{Value, json};

fn tag(values: &[&str]) -> Vec<String> {
    values.iter().map(|v| (*v).to_owned()).collect()
}

/// NIP-10: a direct reply to a thread's root carries one `e` tag, marked `root` or unmarked.
#[test]
fn a_direct_reply_with_one_root_tag_is_listed_with_replies_not_posts() -> Test {
    let root = event(1, 10, 1, "root", vec![])?;
    let own = event(2, 20, 1, "authored", vec![])?;
    let marked = event(2, 30, 1, "marked", vec![tag(&["e", &root.id, "", "root"])])?;
    let positional = event(2, 40, 1, "positional", vec![tag(&["e", &root.id])])?;
    let mention = event(
        2,
        50,
        1,
        "cites",
        vec![tag(&["e", &root.id, "", "mention"])],
    )?;
    let mut engine = Engine::new();
    put(&mut engine, &[&root, &own, &marked, &positional, &mention]);
    for (show, expected) in [
        ("replies", vec![&positional.id, &marked.id]),
        ("posts", vec![&mention.id, &own.id]),
    ] {
        let mut session = Session::default();
        let query = profile(&own.pubkey, &own.pubkey, show);
        input(
            &mut session,
            &mut engine,
            json!({"t":"open","sub":show,"query":query}),
            60_000,
        )?;
        let shown = rows(&output(&mut session, &mut engine)?);
        let ids: Vec<_> = shown
            .iter()
            .filter(|row| row["kind"] == "note")
            .filter_map(|row| row["id"].as_str())
            .collect();
        assert_eq!(ids, expected, "{show}");
    }
    Ok(())
}

/// The person's own write relay is asked, whichever of the profile's lists is open.
#[test]
fn every_profile_list_asks_the_persons_write_relay() -> Test {
    const WRITER: &str = "wss://writer.test/";
    let relays = event(2, 20, 10002, "", vec![tag(&["r", WRITER, "write"])])?;
    for show in ["posts", "replies", "all"] {
        let mut engine = Engine::new();
        put(&mut engine, &[&relays]);
        engine.input(
            Input::Configure {
                relays: vec![RELAY.into()],
            },
            60_000,
        );
        let mut session = Session::default();
        let viewer = event(1, 10, 1, "viewer", vec![])?.pubkey;
        let query = profile(&viewer, &relays.pubkey, show);
        input(
            &mut session,
            &mut engine,
            json!({"t":"open","sub":"person","query":query}),
            60_000,
        )?;
        engine.network.connected(RELAY, 60_001);
        engine.network.connected(WRITER, 60_001);
        let mut sent = Vec::new();
        for now in [60_100, 60_500, 61_000, 63_000] {
            engine.tick(now);
            sent.extend(engine.network.drain_effects());
        }
        let asked = sent.iter().any(|effect| {
            let Effect::Send(url, text) = effect else {
                return false;
            };
            let frame: Value = serde_json::from_str(text).unwrap_or_default();
            url == WRITER
                && frame[0] == "REQ"
                && frame.as_array().is_some_and(|parts| {
                    parts.iter().skip(2).any(|filter| {
                        filter["authors"] == json!([relays.pubkey])
                            && match show {
                                "all" => filter.get("kinds").is_none(),
                                _ => filter["kinds"]
                                    .as_array()
                                    .is_some_and(|kinds| kinds.contains(&json!(1))),
                            }
                    })
                })
        });
        assert!(asked, "{show} never asked {WRITER}: {sent:?}");
    }
    Ok(())
}
