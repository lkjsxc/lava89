//! A hidden feed releases its read, but can reuse a live configured posting socket.
#![allow(clippy::expect_used)]
mod engine_review_support;
use engine_review_support::{RELAY, open};
use lava89_core::engine::{Engine, network::Effect, protocol::Input};

fn reader(write: bool) -> Engine {
    let mut engine = Engine::new();
    let account = "01".repeat(32);
    engine
        .network
        .set_auth_accounts(std::slice::from_ref(&account), Some(&account), 0);
    engine.input(
        Input::Configure {
            relays: vec![RELAY.into()],
        },
        0,
    );
    engine
        .network
        .known
        .get_mut(RELAY)
        .expect("configured")
        .write = write;
    open(&mut engine, Default::default());
    assert!(engine.network.relays[RELAY].connecting);
    engine
}

fn hidden(engine: &mut Engine, now: u64) {
    engine.input(
        Input::Hint {
            focused_sub: None,
            visible_subs: vec![],
            page_hidden: true,
            idle: false,
            save_data: false,
        },
        now,
    );
}

#[test]
fn hiding_releases_the_wire_and_final_view_close_releases_the_socket() {
    let mut engine = reader(true);
    engine.network.connected(RELAY, 10);
    engine.network.drain_effects();
    hidden(&mut engine, 20);
    assert!(
        engine
            .network
            .drain_effects()
            .iter()
            .any(|e| matches!(e, Effect::Send(_, frame) if frame.starts_with("[\"CLOSE\"")))
    );
    assert!(engine.network.relays[RELAY].online);
    engine.input(Input::Close { sub: "feed".into() }, 30);
    assert!(!engine.network.relays[RELAY].online);

    let mut engine = reader(false);
    engine.network.connected(RELAY, 10);
    hidden(&mut engine, 20);
    assert!(!engine.network.relays[RELAY].online);
}

#[test]
fn repeated_hints_do_not_renew_a_hidden_socket_or_retry_an_expired_handshake() {
    let mut engine = reader(true);
    hidden(&mut engine, 1);
    assert!(engine.network.relays[RELAY].connecting);
    engine.network.connected(RELAY, 10);
    hidden(&mut engine, 100_000);
    // Traffic unrelated to a view cannot keep this idle writer open indefinitely.
    engine
        .network
        .message(RELAY, r#"["NOTICE","online"]"#, 119_000);
    assert!(engine.network.relays[RELAY].online);
    engine.network.tick(120_001);
    assert!(!engine.network.relays[RELAY].online);

    let mut engine = reader(true);
    hidden(&mut engine, 1);
    engine.network.drain_effects();
    for now in [15_000, 120_000] {
        engine.network.tick(now);
        assert!(!engine.network.relays[RELAY].connecting);
        assert!(
            !engine
                .network
                .drain_effects()
                .iter()
                .any(|e| matches!(e, Effect::Connect(_)))
        );
    }
}
