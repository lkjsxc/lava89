use super::*;
use crate::engine::{Engine, publication_plan::Destination};
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};

const RELAY: &str = "wss://recovery.test/";
const OTHER: &str = "wss://other.test/";

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn note() -> Result<NostrEvent, &'static str> {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            kind: 1,
            created_at: 1,
            tags: vec![],
            content: "waiting signed note".into(),
        },
        &generate_secret_key(),
    )
    .map_err(|_| "sign test note")
}

fn route(url: &str) -> Destination {
    Destination {
        url: url.into(),
        state: "pending".into(),
        rule: "own".into(),
        reason: None,
    }
}

fn stage(network: &mut Network, event: &NostrEvent, routes: Vec<Destination>) -> TestResult {
    network.note_outbox.enabled = true;
    network.note_outbox.stage(event, None, &routes, 0);
    let checkpoint = network.note_outbox.snapshot().ok_or("missing checkpoint")?;
    network.note_outbox.committed(checkpoint.revision);
    network.stage_publication(
        "post".into(),
        event.clone(),
        routes,
        0,
        event.pubkey.clone(),
    );
    network.track_note_routes(&event.id, None, vec![], 0, true);
    Ok(())
}

fn event_frames(effects: &[Effect]) -> Result<Vec<(&str, Value)>, serde_json::Error> {
    effects
        .iter()
        .filter_map(|effect| match effect {
            Effect::Send(url, text) if text.starts_with("[\"EVENT\"") => {
                Some(serde_json::from_str(text).map(|frame| (url.as_str(), frame)))
            }
            _ => None,
        })
        .collect()
}

#[test]
fn reconnect_sends_retained_note_on_the_scheduled_socket() -> TestResult {
    let event = note()?;
    let mut network = Network::default();
    network.configure(vec![RELAY.into()], 0);
    stage(&mut network, &event, vec![route(RELAY)])?;
    network.tick(0);
    network.drain_effects();

    // Failed handshakes leave the existing transport deadline in charge.
    for now in (1..10_509).step_by(1_501) {
        network.disconnected(RELAY, now);
        let retry_at = network.relays[RELAY].retry_at;
        assert_eq!(retry_at, now + 1_500);
        network.tick(retry_at - 1);
        let effects = network.drain_effects();
        assert!(event_frames(&effects)?.is_empty());
        assert!(!effects.iter().any(|e| matches!(e, Effect::Connect(_))));
        network.tick(retry_at);
        assert!(
            matches!(network.drain_effects().as_slice(), [Effect::Connect(url)] if url == RELAY)
        );
    }
    network.connected(RELAY, 12_009);
    assert_eq!(
        event_frames(&network.drain_effects())?,
        [(RELAY, json!(["EVENT", event]))],
    );
    network.answer_delivery(&event.id, RELAY, true, "stored", 12_010);
    assert!(!network.note_outbox.pending(&event.id));
    Ok(())
}

#[test]
fn failed_handshakes_stop_using_the_publication_schedule_after_it_settles() -> TestResult {
    let event = note()?;
    let mut network = Network::default();
    network.configure(vec![RELAY.into()], 0);
    stage(&mut network, &event, vec![route(RELAY)])?;
    network.tick(0);
    network.drain_effects();
    network.disconnected(RELAY, 9_500);
    network.tick(11_000);
    assert!(
        !network
            .drain_effects()
            .iter()
            .any(|e| matches!(e, Effect::Send(..)))
    );
    network.disconnected(RELAY, 11_001);
    network.tick(18_000);
    network.drain_effects();
    network.tick(18_001);
    let effects = network.drain_effects();
    assert!(event_frames(&effects)?.is_empty());
    assert!(!effects.iter().any(|e| matches!(e, Effect::Connect(_))));
    assert!(network.note_outbox.pending(&event.id));
    Ok(())
}

#[test]
fn a_correlated_read_after_browser_online_resumes_the_note_once() -> TestResult {
    let event = note()?;
    let mut network = Network::default();
    network.configure(vec![RELAY.into()], 0);
    stage(&mut network, &event, vec![route(RELAY)])?;
    network.connected(RELAY, 1);
    assert_eq!(event_frames(&network.drain_effects())?.len(), 1);
    network.tick(8_002);
    network.drain_effects();
    network.note_browser_online(8_003);
    network.wake_relays(8_003);
    let probe = network
        .drain_effects()
        .into_iter()
        .find_map(|effect| match effect {
            Effect::Send(_, text) if text.starts_with("[\"REQ\",\"wake") => Some(text),
            _ => None,
        })
        .ok_or("missing wake probe")?;
    let probe: Value = serde_json::from_str(&probe)?;
    network.message(RELAY, r#"["EOSE","unrelated"]"#, 8_004);
    network.tick(8_004);
    assert!(event_frames(&network.drain_effects())?.is_empty());
    let reply = json!(["EOSE", probe[1]]).to_string();
    network.message(RELAY, &reply, 8_005);
    network.tick(8_005);
    assert_eq!(
        event_frames(&network.drain_effects())?,
        [(RELAY, json!(["EVENT", event]))]
    );
    network.message(RELAY, &reply, 8_006);
    network.tick(8_006);
    assert!(event_frames(&network.drain_effects())?.is_empty());
    Ok(())
}

#[test]
fn an_outbox_retry_reuses_only_the_recovered_socket() -> TestResult {
    let event = note()?;
    let mut engine = Engine::new();
    engine
        .network
        .configure(vec![RELAY.into(), OTHER.into()], 0);
    stage(
        &mut engine.network,
        &event,
        vec![route(RELAY), route(OTHER)],
    )?;
    engine.network.tick(0);
    engine.network.tick(18_000);
    engine.network.drain_effects();
    engine.network.tick(18_001);
    engine.network.drain_effects();
    engine.network.relay_opened(RELAY, 18_002);
    engine.tick(18_002);
    let effects = engine.network.drain_effects();
    assert_eq!(event_frames(&effects)?, [(RELAY, json!(["EVENT", event]))]);
    assert!(!effects.iter().any(|e| matches!(e, Effect::Connect(_))));
    assert_eq!(engine.network.published_routes(&event.id), [RELAY, OTHER]);
    Ok(())
}

#[test]
fn a_late_ok_from_the_previous_route_still_settles_a_recovered_note() -> TestResult {
    let event = note()?;
    let mut engine = Engine::new();
    engine
        .network
        .configure(vec![RELAY.into(), OTHER.into()], 0);
    stage(
        &mut engine.network,
        &event,
        vec![route(RELAY), route(OTHER)],
    )?;
    engine.network.connected(OTHER, 1);
    assert_eq!(
        event_frames(&engine.network.drain_effects())?,
        [(OTHER, json!(["EVENT", event]))]
    );
    engine.network.tick(18_000);
    engine.network.drain_effects();
    engine.network.relay_opened(RELAY, 18_001);
    engine.tick(18_001);
    assert_eq!(
        event_frames(&engine.network.drain_effects())?,
        [(RELAY, json!(["EVENT", event]))]
    );
    let reply = json!(["OK", event.id, true, "stored"]).to_string();
    engine
        .network
        .message_observed(OTHER, &reply, 18_002, |_| {});
    assert!(!engine.network.note_outbox.pending(&event.id));
    Ok(())
}

#[path = "network_write_round_test.rs"]
mod rounds;
