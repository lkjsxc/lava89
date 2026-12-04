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
