use super::*;
use crate::engine::accounts::Accounts;

fn writer() -> Result<(Network, NostrEvent, Accounts), Box<dyn std::error::Error>> {
    let mut accounts = Accounts::default();
    accounts.add("create", None)?;
    let event = accounts
        .sign(&lava89_protocol::UnsignedNostrEvent {
            pubkey: accounts.active.clone().ok_or("owner")?,
            kind: 1,
            created_at: 1,
            tags: vec![],
            content: "delayed".into(),
        })?
        .ok_or("event")?;
    let mut net = Network::default();
    net.configure(vec![RELAY.into()], 0);
    net.configured_reads.insert(RELAY.into(), false);
    stage(&mut net, &event, vec![route(RELAY)])?;
    net.track_note_routes(&event.id, None, vec![], 0, false);
    net.tick(0);
    let effects = net.drain_effects();
    assert!(effects.iter().any(|e| matches!(e, Effect::Connect(_))));
    Ok((net, event, accounts))
}

fn admit(net: &mut Network, event: &NostrEvent, now: u64) -> TestResult {
    net.connected(RELAY, now);
    let effects = net.drain_effects();
    assert_eq!(event_frames(&effects)?, [(RELAY, json!(["EVENT", event]))]);
    net.publication_frame_sent_at(RELAY, &json!(["EVENT", event]).to_string(), true, now);
    Ok(())
}

#[test]
fn slow_upgrade_has_the_full_socket_budget() -> TestResult {
    let (mut net, event, _) = writer()?;
    net.tick(10_000);
    assert!(net.relays[RELAY].connecting);
    admit(&mut net, &event, 11_000)?;
    net.answer_delivery(&event.id, RELAY, true, "", 11_100);
    assert!(!net.note_outbox.pending(&event.id));
    let (mut dead, event, _) = writer()?;
    dead.tick(15_000);
    dead.tick(30_001);
    assert!(!dead.publications.contains_key(&event.id));
    assert!(dead.note_outbox.pending(&event.id));
    assert!(!dead.relays[RELAY].connecting);
    Ok(())
}

#[test]
fn reconnect_gets_a_new_ack_window_but_no_new_identity() -> TestResult {
    let (mut net, event, _) = writer()?;
    admit(&mut net, &event, 1)?;
    net.disconnected(RELAY, 3_000);
    net.tick(4_500);
    admit(&mut net, &event, 7_500)?;
    net.tick(8_500);
    assert!(
        net.publications
            .get(&event.id)
            .is_some_and(|p| p.pending_on(RELAY, 8_500))
    );
    net.answer_delivery(&event.id, RELAY, true, "", 8_501);
    assert!(!net.note_outbox.pending(&event.id));
    Ok(())
}

#[test]
fn a_silent_new_writer_reconnects_once_even_on_thin_links() -> TestResult {
    for thin in [false, true] {
        let (mut net, event, _) = writer()?;
        if thin {
            net.optimizer
                .link
                .set_hint(Some(crate::optimizer::link::Hint::VeryThin));
        }
        admit(&mut net, &event, 1)?;
        for at in (501..=11_001).step_by(500) {
            net.tick(at);
        }
        let effects = net.drain_effects();
        assert_eq!(
            effects
                .iter()
                .filter(|e| matches!(e, Effect::Connect(_)))
                .count(),
            1
        );
        assert!(
            !effects
                .iter()
                .any(|e| matches!(e, Effect::Send(_, frame) if frame.starts_with("[\"REQ\"")))
        );
        admit(&mut net, &event, 11_002)?;
        net.tick(30_001);
        assert!(!net.publications.contains_key(&event.id));
        assert!(net.note_outbox.pending(&event.id));
    }
    Ok(())
}

#[test]
fn failed_send_retires_even_without_close_callback() -> TestResult {
    for frame in [
        json!(["REQ", "w1", {}]),
        json!(["AUTH", {}]),
        json!(["EVENT", {}]),
    ] {
        let (mut net, event, _) = writer()?;
        net.connected(RELAY, 1);
        net.drain_effects();
        let text = if frame[0] == "EVENT" {
            json!(["EVENT", event])
        } else {
            frame
        }
        .to_string();
        net.publication_frame_sent_at(RELAY, &text, false, 2);
        assert!(!net.relays[RELAY].online);
        net.publication_frame_sent_at(RELAY, &text, false, 3);
        assert_eq!(net.relays[RELAY].failures, 1);
        net.tick(1_502);
        admit(&mut net, &event, 1_600)?;
    }
    Ok(())
}
