use lava89_core::engine::{
    Engine,
    network::Effect,
    protocol::{Input, Query},
};
use serde_json::{Value, json};

#[test]
fn overlapping_wakes_retire_only_the_unanswered_socket() -> Result<(), Box<dyn std::error::Error>> {
    let mut engine = Engine::new();
    let healthy = "wss://healthy.test/";
    let silent = "wss://silent.test/";
    let now = 200_000;
    engine.input(
        Input::Configure {
            relays: vec![healthy.into(), silent.into()],
        },
        now,
    );
    engine.input(
        Input::Open {
            sub: "feed".into(),
            query: Query::default(),
        },
        now,
    );
    for relay in [healthy, silent] {
        engine.network.connected(relay, now);
    }
    engine.network.drain_effects();
    let wake = now + 180_000;
    engine.network.wake_relays(wake);
    engine.network.wake_relays(wake + 1);
    let effects = engine.network.drain_effects();
    assert_eq!(effects.len(), 2);
    engine.tick(wake + 5);
    assert!(
        !engine
            .network
            .drain_effects()
            .iter()
            .any(|effect| matches!(effect, Effect::Disconnect(_))),
        "the clock jump must leave time for the probe reply"
    );
    for effect in effects {
        let Effect::Send(relay, text) = effect else {
            return Err("expected relay probe".into());
        };
        let frame: Value = serde_json::from_str(&text)?;
        assert_eq!(frame[0], "REQ");
        assert_eq!(frame[2]["limit"], 0);
        if relay == healthy {
            engine
                .network
                .message(healthy, &json!(["EOSE", frame[1]]).to_string(), wake + 20);
        }
    }
    assert!(
        matches!(engine.network.drain_effects().as_slice(), [Effect::Send(relay, frame)] if relay == healthy && frame.starts_with("[\"CLOSE\""))
    );
    engine.tick(wake + 4_000);
    let effects = engine.network.drain_effects();
    let replaced: Vec<_> = effects
        .iter()
        .filter_map(|e| match e {
            Effect::Disconnect(url) | Effect::Connect(url) => Some(url.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(replaced, [silent, silent]);
    Ok(())
}

#[test]
fn unanswered_reads_probe_only_previously_responsive_connections()
-> Result<(), Box<dyn std::error::Error>> {
    use lava89_core::engine::protocol::Source;
    let mut engine = Engine::new();
    let now = 200_000;
    let peer = "wss://read.test/";
    engine.input(
        Input::Configure {
            relays: vec![peer.into()],
        },
        now,
    );
    engine.input(
        Input::Open {
            sub: "feed".into(),
            query: Query::default(),
        },
        now,
    );
    engine.network.connected(peer, now);
    let first = engine
        .network
        .drain_effects()
        .into_iter()
        .find_map(|effect| match effect {
            Effect::Send(_, text) if text.starts_with("[\"REQ\"") => Some(text),
            _ => None,
        })
        .ok_or("missing read")?;
    let first: Value = serde_json::from_str(&first)?;
    let is_probe =
        |effect: &Effect| matches!(effect, Effect::Send(_, s) if s.starts_with("[\"REQ\",\"wake"));
    engine.tick(now + 3_100);
    assert!(!engine.network.drain_effects().iter().any(is_probe));
    engine
        .network
        .message(peer, &json!(["EOSE", first[1]]).to_string(), now + 3_101);
    engine.tick(now + 6_201);
    assert!(!engine.network.drain_effects().iter().any(is_probe));
    engine.input(
        Input::Open {
            sub: "topic".into(),
            query: Query {
                source: Source::Hashtag,
                target: Some("handover".into()),
                ..Default::default()
            },
        },
        now + 6_300,
    );
    let mut probes = 0;
    for step in (6_300..=11_300).step_by(100) {
        engine.tick(now + step);
        probes += engine
            .network
            .drain_effects()
            .iter()
            .filter(|e| is_probe(e))
            .count();
    }
    assert_eq!(probes, 1);
    // Any valid reply disproves total silence, even if it is not the probe's EOSE.
    engine.network.message(
        peer,
        &json!(["NOTICE", "still connected"]).to_string(),
        now + 11_301,
    );
    engine.tick(now + 12_900);
    assert!(
        !engine
            .network
            .drain_effects()
            .iter()
            .any(|e| matches!(e, Effect::Disconnect(_)))
    );
    Ok(())
}

#[test]
fn resumed_worker_checks_once_after_background_throttling() {
    let mut engine = Engine::new();
    let peer = "wss://quiet.test/";
    engine.input(
        Input::Configure {
            relays: vec![peer.into()],
        },
        1,
    );
    engine.input(
        Input::Open {
            sub: "feed".into(),
            query: Query::default(),
        },
        1,
    );
    engine.network.connected(peer, 1);
    engine.network.drain_effects();
    for (gap, now, expected) in [
        (500, 501, 0),
        (60_000, 60_501, 0),
        (60_000, 120_501, 0),
        (500, 121_001, 1),
        (500, 121_501, 0),
    ] {
        engine.network.observe_timer_gap(gap, now);
        let count = engine
            .network
            .drain_effects()
            .into_iter()
            .filter(
                |effect| matches!(effect, Effect::Send(_, s) if s.starts_with("[\"REQ\",\"wake")),
            )
            .count();
        assert_eq!(count, expected);
    }
}
