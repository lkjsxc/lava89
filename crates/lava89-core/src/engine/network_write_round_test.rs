use super::*;
use crate::engine::accounts::Accounts;

fn authorize(
    net: &mut Network,
    accounts: &Accounts,
    job: &auth::AuthRequest,
    now: u64,
) -> TestResult {
    let auth = accounts.sign(&job.event)?.ok_or("auth signature")?;
    let id = auth.id.clone();
    net.auth_signed(job, Ok(auth), now);
    assert!(net.auth_answer(RELAY, &id, true, "", now));
    Ok(())
}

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

fn require_auth(net: &mut Network, event: &NostrEvent, now: u64) {
    net.message_observed(
        RELAY,
        &json!(["OK", event.id, false, "auth-required: sign in"]).to_string(),
        now,
        |_| {},
    );
}

#[test]
fn slow_auth_keeps_the_note_and_restarts_the_ack_window() -> TestResult {
    let (mut net, event, accounts) = writer()?;
    admit(&mut net, &event, 1)?;
    net.auth_challenge(RELAY, "first".into());
    require_auth(&mut net, &event, 10);
    let job = net
        .next_auth(std::slice::from_ref(&event.pubkey), None, 11)
        .ok_or("auth")?;
    net.tick(9_010);
    assert!(net.auth_current(&job, 9_010));
    authorize(&mut net, &accounts, &job, 9_011)?;
    net.tick(9_012);
    assert_eq!(
        event_frames(&net.drain_effects())?,
        [(RELAY, json!(["EVENT", event]))]
    );
    net.publication_frame_sent_at(RELAY, &json!(["EVENT", event]).to_string(), true, 9_012);
    net.tick(10_000);
    assert!(net.publications[&event.id].pending_on(RELAY, 10_000));
    net.answer_delivery(&event.id, RELAY, true, "", 10_001);
    assert!(!net.note_outbox.pending(&event.id));
    Ok(())
}

#[test]
fn expired_auth_refreshes_the_socket_only_once() -> TestResult {
    let (mut net, event, accounts) = writer()?;
    admit(&mut net, &event, 1)?;
    for round in 0..2 {
        let at = 100 + round * 3_000;
        net.auth_challenge(RELAY, "first".into());
        require_auth(&mut net, &event, at);
        let job = net
            .next_auth(std::slice::from_ref(&event.pubkey), None, at + 1)
            .ok_or("missing auth")?;
        authorize(&mut net, &accounts, &job, at + 2)?;
        net.tick(at + 3);
        net.drain_effects();
        net.auth_challenge(RELAY, "first".into());
        require_auth(&mut net, &event, at + 4);
        net.tick(at + 505);
        assert!(!net.auth_current(&job, at + 506));
        if round == 0 {
            assert!(!net.relays[RELAY].online);
            net.tick(at + 2_100);
            admit(&mut net, &event, at + 2_200)?;
        } else {
            assert!(!net.publications.contains_key(&event.id));
        }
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

#[test]
fn a_rotated_challenge_wins_the_grace_period_and_the_ninth_redials() -> TestResult {
    let (mut net, event, accounts) = writer()?;
    admit(&mut net, &event, 1)?;
    let keys = std::slice::from_ref(&event.pubkey);
    net.auth_challenge(RELAY, "original".into());
    require_auth(&mut net, &event, 10);
    let first = net.next_auth(keys, None, 11).ok_or("missing auth")?;
    authorize(&mut net, &accounts, &first, 12)?;
    net.tick(13);
    net.drain_effects();
    require_auth(&mut net, &event, 1_000);
    net.tick(1_250);
    assert!(net.relays[RELAY].online);
    net.auth_challenge(RELAY, "rotated".into());
    let second = net.next_auth(keys, None, 1_251).ok_or("no rotation")?;
    assert!(!net.auth_current(&first, 1_252));
    assert!(net.auth_current(&second, 1_252));
    for i in 3..=9 {
        net.auth_challenge(RELAY, i.to_string());
    }
    net.tick(1_800);
    assert!(!net.relays[RELAY].online);
    let late = accounts.sign(&second.event)?.ok_or("auth signature")?;
    net.auth_signed(&second, Ok(late), 1_801);
    assert!(net.next_auth(keys, None, 1_802).is_none());
    assert!(
        !net.drain_effects()
            .iter()
            .any(|e| matches!(e, Effect::Send(_, text) if text.starts_with("[\"AUTH\"")))
    );
    Ok(())
}
