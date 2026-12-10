use super::*;
use crate::engine::publication_plan::Destination;
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};

const RELAY: &str = "wss://quiet.test/";
type TestResult = Result<(), Box<dyn std::error::Error>>;

// One reaction pressed at `at` onto a socket opened at 1 ms and last heard at `heard`.
fn press(heard: u64, at: u64) -> Result<(Network, NostrEvent), Box<dyn std::error::Error>> {
    let event = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 1,
            kind: 7,
            content: "+".into(),
            tags: vec![vec!["e".into(), "a".repeat(64)]],
        },
        &generate_secret_key(),
    )
    .map_err(|_| "sign fixture reaction")?;
    let mut network = Network {
        relay_order: vec![RELAY.into()],
        ..Network::default()
    };
    let route = Destination {
        url: RELAY.into(),
        rule: "own".into(),
        state: "pending".into(),
        reason: None,
    };
    network.stage_counted_act("action".into(), event.clone(), vec![route], at);
    network.relay_opened(RELAY, 1);
    if let Some(r) = network.relays.get_mut(RELAY) {
        r.last_rx = heard;
    }
    network.send_pending(at);
    Ok((network, event))
}

fn sent(network: &mut Network) -> Vec<String> {
    network
        .drain_effects()
        .into_iter()
        .map(|effect| match effect {
            Effect::Send(_, raw) => serde_json::from_str::<Value>(&raw)
                .map_or_else(|_| "?".into(), |v| v[0].as_str().unwrap_or("?").to_string()),
            Effect::Disconnect(_) => "disconnect".into(),
            Effect::Connect(_) => "connect".into(),
            _ => String::new(),
        })
        .filter(|kind| !kind.is_empty())
        .collect()
}

#[test]
fn a_write_onto_a_quiet_dead_socket_reconnects_after_one_probe_wait() -> TestResult {
    let (mut network, _) = press(1, 60_000)?;
    assert_eq!(sent(&mut network), ["EVENT", "REQ"]);
    // The Worker wakes for the probe's deadline rather than its next quiet turn.
    assert_eq!(network.next_wake_deadline(), Some(63_000));
    network.drive_connections(62_999);
    assert!(network.relays[RELAY].online);
    network.drive_connections(63_000);
    let effects = sent(&mut network);
    assert!(effects.contains(&"disconnect".to_string()), "{effects:?}");
    assert!(effects.contains(&"connect".to_string()), "{effects:?}");
    Ok(())
}

#[test]
fn a_write_onto_a_socket_heard_within_one_probe_wait_sends_no_probe() -> TestResult {
    let (mut network, _) = press(58_000, 60_000)?;
    assert_eq!(sent(&mut network), ["EVENT"]);
    Ok(())
}

#[test]
fn a_socket_that_died_seconds_before_the_press_is_probed_with_the_write() -> TestResult {
    // Heard 4 s ago: before, the write waited 3 s to look stalled, then 3 s for a probe.
    let (mut network, _) = press(56_000, 60_000)?;
    assert_eq!(sent(&mut network), ["EVENT", "REQ"]);
    assert_eq!(network.next_wake_deadline(), Some(63_000));
    Ok(())
}

#[test]
fn a_measured_socket_waits_four_round_trips_and_one_second_at_least() -> TestResult {
    let (mut network, _) = press(1, 1)?;
    sent(&mut network);
    let event = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 2,
            kind: 7,
            content: "+".into(),
            tags: vec![vec!["e".into(), "b".repeat(64)]],
        },
        &generate_secret_key(),
    )
    .map_err(|_| "sign fixture reaction")?;
    if let Some(r) = network.relays.get_mut(RELAY) {
        r.wake_probe = None;
        r.read_rtt = Some((59_000, 100));
        r.last_rx = 58_500;
    }
    let route = Destination {
        url: RELAY.into(),
        rule: "own".into(),
        state: "pending".into(),
        reason: None,
    };
    network.stage_counted_act("second".into(), event, vec![route], 60_000);
    network.send_pending(60_000);
    assert!(sent(&mut network).contains(&"REQ".to_string()));
    assert_eq!(network.next_wake_deadline(), Some(61_000));
    Ok(())
}

#[test]
fn any_reply_on_a_quiet_socket_keeps_it() -> TestResult {
    let (mut network, event) = press(1, 60_000)?;
    sent(&mut network);
    network.message(
        RELAY,
        &json!(["OK", event.id, true, ""]).to_string(),
        60_200,
    );
    assert!(network.relays[RELAY].wake_probe.is_none());
    // Released once idle, perhaps, but never torn down and dialed again.
    network.drive_connections(63_000);
    network.drive_connections(70_000);
    assert!(!sent(&mut network).contains(&"connect".to_string()));
    Ok(())
}
