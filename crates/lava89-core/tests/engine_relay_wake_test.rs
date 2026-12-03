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
