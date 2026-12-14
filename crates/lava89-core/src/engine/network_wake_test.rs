use super::*;
use crate::optimizer::link::Hint;

const URL: &str = "wss://example.test/";

fn connected() -> Network {
    let mut network = Network::default();
    network.configure(vec![URL.into()], 0);
    network.library_idle_until = 20_000;
    network.relay_opened(URL, 1);
    network
}

fn current_probe(network: &Network) -> Result<Probe, &'static str> {
    network.relays[URL].wake_probe.ok_or("missing wake probe")
}

fn reply(network: &mut Network, probe: Probe, now: u64) {
    network.message(URL, &json!(["EOSE", probe.wire()]).to_string(), now);
}

#[test]
fn expired_foreground_probe_reconnects_warm_route_once() -> Result<(), &'static str> {
    let mut network = connected();
    network.wake_relays(1000);
    let previous = current_probe(&network)?;
    reply(&mut network, previous, 1020);

    network.wake_relays(1600);
    let probe = current_probe(&network)?;
    assert_ne!(probe.id, previous.id);
    assert_eq!(probe.deadline, 1850);
    reply(&mut network, previous, 1700);
    network.wake_relays(1810);
    network.drain_effects();
    network.drive_connections(1849);
    assert!(network.relays[URL].online);
    assert_eq!(current_probe(&network)?.id, probe.id);

    network.drive_connections(1850);
    network.drive_connections(1851);
    let effects = network.drain_effects();
    assert_eq!(
        effects
            .iter()
            .filter(|effect| matches!(effect, Effect::Disconnect(url) if url == URL))
            .count(),
        1
    );
    assert_eq!(
        effects
            .iter()
            .filter(|effect| matches!(effect, Effect::Connect(url) if url == URL))
            .count(),
        1
    );

    network.relay_opened(URL, 1870);
    network.wake_relays(2150);
    assert_eq!(
        current_probe(&network)?.deadline,
        5150,
        "new socket starts with no RTT evidence"
    );
    Ok(())
}

#[test]
fn a_qualified_route_remains_open_when_its_wake_answers() -> Result<(), &'static str> {
    let mut network = connected();
    network.wake_relays(1000);
    let first = current_probe(&network)?;
    assert_eq!(first.deadline, 4000);
    reply(&mut network, first, 1040);
    network.wake_relays(1600);
    let current = current_probe(&network)?;
    reply(&mut network, current, 1800);
    network.drive_connections(3000);
    assert!(network.relays[URL].online);
    assert!(network.relays[URL].wake_probe.is_none());

    network.wake_relays(3100);
    assert_eq!(
        current_probe(&network)?.deadline,
        3900,
        "a slower reply extends the next wait"
    );
    Ok(())
}

#[test]
fn thin_link_keeps_the_full_wait_after_a_fast_probe() -> Result<(), &'static str> {
    let mut network = connected();
    network.optimizer.link.set_hint(Some(Hint::VeryThin));
    network.wake_relays(1000);
    let first = current_probe(&network)?;
    reply(&mut network, first, 1040);
    network.wake_relays(1600);
    assert_eq!(current_probe(&network)?.deadline, 10_600);
    Ok(())
}

#[test]
fn long_suspension_uses_the_full_wait_again() -> Result<(), &'static str> {
    let mut network = connected();
    network.wake_relays(1000);
    let first = current_probe(&network)?;
    reply(&mut network, first, 1040);
    let resumed = 1040 + lifecycle::SOCKET_SILENCE_MS;
    network.wake_relays(resumed);
    assert_eq!(current_probe(&network)?.deadline, resumed + 3000);
    Ok(())
}

#[test]
fn first_note_waits_for_the_measured_foreground_check() -> Result<(), Box<dyn std::error::Error>> {
    use crate::engine::{
        Engine,
        protocol::{Input, Query},
        publication_plan::Destination,
    };
    use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};

    let event = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 1,
            kind: 1,
            content: "wake post".into(),
            tags: vec![],
        },
        &generate_secret_key(),
    )
    .map_err(|_| "sign test note")?;
    let note_frame = json!(["EVENT", &event]).to_string();
    let writes = |effects: &[Effect]| {
        effects
            .iter()
            .filter(|effect| matches!(effect, Effect::Send(_, frame) if frame == &note_frame))
            .count()
    };

    for responsive in [true, false] {
        let mut engine = Engine::new();
        engine.input(
            Input::Configure {
                relays: vec![URL.into()],
            },
            1_000,
        );
        engine.input(
            Input::Open {
                sub: "feed".into(),
                query: Query::default(),
            },
            1_000,
        );
        let network = &mut engine.network;
        network.connected(URL, 1_000);
        let frame = network
            .drain_effects()
            .into_iter()
            .find_map(|effect| match effect {
                Effect::Send(_, text) if text.starts_with("[\"REQ\"") => Some(text),
                _ => None,
            })
            .ok_or("missing ordinary read")?;
        let read: Value = serde_json::from_str(&frame)?;
        let eose = json!(["EOSE", read[1]]).to_string();
        network.message(URL, &eose, 1_020);
        network.message(URL, &eose, 1_500); // duplicate EOSE cannot remeasure the read

        network.wake_relays(1_600);
        let probe = current_probe(network)?;
        assert_eq!(probe.deadline, 1_850);
        network.drain_effects();
        let routes = vec![Destination {
            url: URL.into(),
            state: "pending".into(),
            rule: "own".into(),
            reason: None,
        }];
        network.note_outbox.enabled = true;
        network.note_outbox.stage(&event, None, &routes, 1_601);
        let checkpoint = network.note_outbox.snapshot().ok_or("missing checkpoint")?;
        network.note_outbox.committed(checkpoint.revision);
        network.stage_publication(
            "post".into(),
            event.clone(),
            routes,
            1_601,
            event.pubkey.clone(),
        );
        network.tick(1_649);
        assert_eq!(writes(&network.drain_effects()), 0);

        if responsive {
            reply(network, probe, 1_650);
            network.tick(1_650);
        } else {
            network.tick(1_849);
            assert_eq!(writes(&network.drain_effects()), 0);
            network.tick(1_850);
            let effects = network.drain_effects();
            assert_eq!(writes(&effects), 0);
            assert!(
                effects
                    .iter()
                    .any(|effect| matches!(effect, Effect::Disconnect(url) if url == URL))
            );
            assert!(
                effects
                    .iter()
                    .any(|effect| matches!(effect, Effect::Connect(url) if url == URL))
            );
            network.connected(URL, 1_851);
        }
        assert_eq!(writes(&network.drain_effects()), 1);
        network.tick(1_900);
        assert_eq!(writes(&network.drain_effects()), 0);
    }
    Ok(())
}

#[test]
fn rounds_resume_replaces_an_expired_probe_once() -> Result<(), &'static str> {
    for at in [6_500, 10_800_001] {
        for timer_first in [false, true] {
            let mut net = connected();
            net.library_idle_until = at + 5_000;
            net.wake_relays(1_000);
            let old = current_probe(&net)?;
            if !timer_first {
                net.wake_relays(at);
            }
            net.observe_timer_gap(at - 1_000, at);
            net.tick(at);
            let fresh = current_probe(&net)?;
            assert_ne!(old.id, fresh.id);
            reply(&mut net, old, at + 10);
            net.wake_relays(at + 600);
            assert_eq!(current_probe(&net)?.deadline, fresh.deadline);
            net.tick(fresh.deadline);
            assert!(!net.relays[URL].online);
        }
    }
    Ok(())
}
