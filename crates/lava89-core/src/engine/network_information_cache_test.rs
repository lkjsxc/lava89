use super::*;
const A: &str = "wss://one.test/";
const B: &str = "wss://two.test/";
#[test]
fn failed_and_pending_inspections_survive_route_churn() {
    let mut network = Network::default();
    network.configure(vec![A.into()], 100);
    assert!(matches!(network.drain_effects().as_slice(), [Effect::Inspect(url)] if url == A));
    network.configure(vec![B.into()], 200);
    network.drain_effects();
    network.configure(vec![A.into()], 300);
    assert!(
        !network
            .drain_effects()
            .iter()
            .any(|effect| matches!(effect, Effect::Inspect(_)))
    );
    network.now = 300;
    network.relay_information_unavailable(A);
    network.configure(vec![B.into()], 400);
    network.drain_effects();
    network.configure(vec![A.into()], 500);
    assert!(matches!(network.relays[A].info, InfoState::Missing));
    assert!(
        !network
            .drain_effects()
            .iter()
            .any(|effect| matches!(effect, Effect::Inspect(_)))
    );
    network.configure(vec![B.into()], FAILURE_MS + 600);
    network.drain_effects();
    network.configure(vec![A.into()], FAILURE_MS + 700);
    assert!(
        network
            .drain_effects()
            .iter()
            .any(|effect| matches!(effect, Effect::Inspect(url) if url == A))
    );
}

#[test]
fn successful_limits_survive_readmission() {
    let mut network = Network::default();
    network.configure(vec![A.into()], 100);
    network.drain_effects();
    network.relay_information(
        A,
        r#"{"supported_nips":[1,50],"limitation":{"max_limit":17}}"#,
    );
    network.configure(vec![B.into()], 200);
    network.drain_effects();
    network.configure(vec![A.into()], 300);
    assert_eq!(network.relays[A].max_limit, 17);
    assert!(network.relays[A].nip11);
    assert!(
        !network
            .drain_effects()
            .iter()
            .any(|effect| matches!(effect, Effect::Inspect(_)))
    );
}

#[test]
fn hint_admission_does_not_abort_selected_reader() {
    let mut network = Network::default();
    network.configure(vec![A.into()], 100);
    network.admit_reader(B, 100);
    network.read_outboxes.insert(B.into());
    if let Some(relay) = network.relays.get_mut(B) {
        relay.connecting = true;
    }
    network.drain_effects();
    network.configure_hints(vec![A.into(), "wss://hint.test/".into()], 200);
    assert!(network.relays[B].connecting);
    assert!(
        !network
            .drain_effects()
            .iter()
            .any(|effect| matches!(effect, Effect::Disconnect(url) if url == B))
    );
}

#[test]
fn secure_host_skips_insecure_relay_inspection() {
    let mut network = Network::default();
    network.set_secure_transport_only(true);
    let insecure = "ws://insecure.test/";
    network.configure(vec![A.into(), insecure.into()], 100);
    assert!(network.transport_blocked(insecure));
    assert_eq!(
        network.relays[insecure].last_error.as_deref(),
        Some("insecure-relay-url")
    );
    assert!(
        network
            .drain_effects()
            .iter()
            .all(|effect| !matches!(effect, Effect::Inspect(url) if url == insecure))
    );
    network.library_idle_until = 10_000;
    network.tick_with_store(100, None);
    let effects = network.drain_effects();
    assert!(
        effects
            .iter()
            .any(|effect| matches!(effect, Effect::Connect(url) if url == A))
    );
    assert!(
        !effects
            .iter()
            .any(|effect| matches!(effect, Effect::Connect(url) if url == insecure))
    );
}
#[test]
fn cancelled_handshake_rests_before_another_attempt() {
    let mut network = Network::default();
    network.configure(vec![A.into()], 100);
    network.library_idle_until = 10_000;
    network.tick_with_store(100, None);
    assert!(
        network
            .drain_effects()
            .iter()
            .any(|effect| matches!(effect, Effect::Connect(url) if url == A))
    );
    network.library_idle_until = 0;
    network.tick_with_store(200, None);
    assert!(
        network
            .drain_effects()
            .iter()
            .any(|effect| matches!(effect, Effect::Disconnect(url) if url == A))
    );
    network.library_idle_until = 10_000;
    network.tick_with_store(201, None);
    assert!(
        !network
            .drain_effects()
            .iter()
            .any(|effect| matches!(effect, Effect::Connect(url) if url == A))
    );
    network.tick_with_store(2_200, None);
    assert!(
        network
            .drain_effects()
            .iter()
            .any(|effect| matches!(effect, Effect::Connect(url) if url == A))
    );
}
