use super::*;
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};

const RELAY: &str = "wss://loopback.test/";
const OTHER: &str = "wss://second.test/";
type TestResult = Result<(), Box<dyn std::error::Error>>;

fn send() -> Result<(Network, NostrEvent), Box<dyn std::error::Error>> {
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
        relay_order: vec![RELAY.into(), OTHER.into()],
        ..Network::default()
    };
    let routes = [RELAY, OTHER]
        .into_iter()
        .map(|url| Destination {
            url: url.into(),
            rule: "own".into(),
            state: "pending".into(),
            reason: None,
        })
        .collect();
    network.stage_counted_act("action".into(), event.clone(), routes, 0);
    network.relay_opened(RELAY, 1);
    network.relay_opened(OTHER, 1);
    network.send_pending(1);
    let frames = event_frames(&mut network)?;
    assert_eq!(frames.len(), 2);
    for (relay, frame) in frames {
        network.publication_frame_sent_at(&relay, &frame, true, 1);
    }
    Ok((network, event))
}

fn event_frames(network: &mut Network) -> Result<Vec<(String, String)>, serde_json::Error> {
    let mut sent = vec![];
    for effect in network.drain_effects() {
        if let Effect::Send(relay, raw) = effect
            && serde_json::from_str::<Value>(&raw)?[0] == "EVENT"
        {
            sent.push((relay, raw));
        }
    }
    Ok(sent)
}

fn resolutions(network: &mut Network) -> Vec<Vec<Delivery>> {
    network
        .drain_output()
        .into_iter()
        .filter_map(|output| match output {
            Output::Result { deliveries, .. } => Some(deliveries),
            _ => None,
        })
        .collect()
}

#[test]
fn a_late_ok_settles_the_exact_action_once() -> TestResult {
    let (mut network, event) = send()?;
    network.send_pending(5_001);
    assert!(event_frames(&mut network)?.is_empty());
    network.answer_delivery(&event.id, OTHER, false, "blocked: refusal", 8_000);
    network.settle(30_000);
    assert!(resolutions(&mut network).is_empty());
    assert!(!network.can_stage_publication(&event.id));

    network.answer_delivery(&"b".repeat(64), RELAY, true, "", 32_000);
    network.answer_delivery(&event.id, "wss://unknown.test/", true, "", 32_000);
    assert!(resolutions(&mut network).is_empty());
    network.answer_delivery(&event.id, RELAY, true, "", 32_000);
    let results = resolutions(&mut network);
    assert_eq!(results.len(), 1);
    assert!(
        results[0]
            .iter()
            .any(|d| d.relay == RELAY && d.state == "accepted")
    );
    network.answer_delivery(&event.id, RELAY, true, "", 33_000);
    network.settle(60_000);
    assert!(resolutions(&mut network).is_empty());
    Ok(())
}

#[test]
fn a_lost_socket_carries_the_action_once_more() -> TestResult {
    // Owner Post 199412: a reaction written into a socket that had silently died was never sent on its replacement.
    let (mut network, event) = send()?;
    network.disconnected(RELAY, 6_000);
    network.relay_opened(RELAY, 6_200);
    network.send_pending(6_200);
    let frames = event_frames(&mut network)?;
    assert_eq!(frames.len(), 1);
    assert_eq!(frames[0].0, RELAY);
    network.publication_frame_sent_at(RELAY, &frames[0].1, true, 6_200);
    // Silence on the new socket still does not repeat it.
    network.send_pending(11_201);
    network.send_pending(20_000);
    assert!(event_frames(&mut network)?.is_empty());
    network.answer_delivery(&event.id, RELAY, true, "", 6_300);
    let results = resolutions(&mut network);
    assert_eq!(results.len(), 1);
    assert!(
        results[0]
            .iter()
            .any(|d| d.relay == RELAY && d.state == "accepted")
    );
    // An answered route is not sent again after a later loss.
    network.disconnected(RELAY, 7_000);
    network.relay_opened(RELAY, 7_500);
    network.send_pending(7_500);
    assert!(
        event_frames(&mut network)?
            .iter()
            .all(|(relay, _)| relay != RELAY)
    );
    Ok(())
}

#[test]
fn finite_readback_settles_only_the_requested_event() -> TestResult {
    let (mut network, event) = send()?;
    network.settle(30_000);
    network.settle(37_000);
    let wire = network
        .drain_effects()
        .into_iter()
        .find_map(|effect| {
            let Effect::Send(relay, raw) = effect else {
                return None;
            };
            let frame: Value = serde_json::from_str(&raw).ok()?;
            if relay == RELAY && frame[0] == "REQ" && frame[2]["ids"][0] == event.id {
                return frame[1].as_str().map(str::to_owned);
            }
            None
        })
        .ok_or("missing exact-ID readback")?;
    let mut wrong = event.clone();
    wrong.id = "b".repeat(64);
    assert!(!network.delivery_event(RELAY, &wire, &wrong));
    assert!(network.delivery_event(RELAY, &wire, &event));
    assert!(resolutions(&mut network).is_empty());
    network.observe_verified(RELAY, &event, 37_001);
    let results = resolutions(&mut network);
    assert_eq!(results.len(), 1);
    assert!(
        results[0]
            .iter()
            .any(|d| d.relay == RELAY && d.state == "accepted")
    );
    Ok(())
}

#[test]
fn late_refusal_and_unanswered_routes_remain_unaccepted() -> TestResult {
    let (mut network, event) = send()?;
    network.settle(30_000);
    network.answer_delivery(&event.id, RELAY, false, "blocked: refusal", 32_000);
    assert!(resolutions(&mut network).is_empty());
    network.answer_delivery(&event.id, OTHER, false, "blocked: refusal", 32_001);
    let results = resolutions(&mut network);
    assert_eq!(results.len(), 1);
    assert!(results[0].iter().all(|d| d.state == "rejected"));

    let (mut network, _) = send()?;
    network.settle(30_000);
    network.settle(59_999);
    assert!(resolutions(&mut network).is_empty());
    network.settle(60_000);
    let results = resolutions(&mut network);
    assert_eq!(results.len(), 1);
    assert!(results[0].iter().all(|d| d.state == "timeout"));
    Ok(())
}

#[test]
fn rounds_delayed_readback_can_redial_before_expiry() -> TestResult {
    let (mut net, event) = send()?;
    net.settle(30_000);
    net.disconnected(RELAY, 31_000);
    net.tick(36_000);
    net.drain_effects();
    net.tick(41_000);
    assert!(net.relays[RELAY].connecting);
    net.connected(RELAY, 42_000);
    let (wire, _) = net.receipts[&event.id]
        .checks
        .get(RELAY)
        .ok_or("no readback")?;
    let frame = json!(["REQ",wire,{"ids":[event.id],"limit":1}]).to_string();
    net.publication_frame_sent_at(RELAY, &frame, false, 42_001);
    net.tick(48_000);
    net.connected(RELAY, 48_500);
    assert!(net.receipts[&event.id].checks.contains_key(RELAY));
    net.observe_verified(RELAY, &event, 48_501);
    assert_eq!(resolutions(&mut net).len(), 1);
    Ok(())
}
