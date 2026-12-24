//! Direct library socket leases and verified relay frames.
#![allow(clippy::expect_used)]
use super::*;
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};

#[path = "network_library_eose_test.rs"]
mod eose;
#[path = "network_library_publish_test.rs"]
mod publish;
#[path = "network_library_replay_test.rs"]
mod replay;
#[path = "network_library_slow_test.rs"]
mod slow;

const RELAY: &str = "wss://library.test/";
const NOW: u64 = 10_000;

fn frames(net: &mut LibraryNetwork) -> Vec<Value> {
    net.effects()
        .into_iter()
        .filter_map(|effect| match effect {
            Effect::Send(_, text) => serde_json::from_str(&text).ok(),
            _ => None,
        })
        .collect()
}

#[test]
fn library_reuses_configured_socket_for_publish_then_releases_idle() {
    let mut lib = LibraryNetwork::default();
    lib.configure(vec![RELAY.into()], NOW).expect("configure");
    assert!(
        lib.effects()
            .iter()
            .any(|e| matches!(e, Effect::Connect(url) if url == RELAY))
    );
    lib.connected(RELAY, NOW + 1);
    lib.subscribe("s".into(), vec![json!({"kinds":[1],"limit":0})], NOW + 2)
        .expect("subscribe");
    let req = frames(&mut lib)
        .into_iter()
        .find(|f| f[0] == "REQ")
        .expect("REQ");
    lib.message(RELAY, &json!(["EOSE", req[1]]).to_string(), NOW + 3);
    assert!(lib.output().iter().any(|m| m["t"] == "eose"));
    lib.unsubscribe("s", NOW + 4);
    let effects = lib.effects();
    assert!(
        effects
            .iter()
            .any(|e| matches!(e, Effect::Send(_, text) if text.starts_with("[\"CLOSE\"")))
    );
    assert!(!effects.iter().any(|e| matches!(e, Effect::Disconnect(_))));
    let key = generate_secret_key();
    let event = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 1,
            kind: 1,
            tags: vec![],
            content: "post".into(),
        },
        &key,
    )
    .expect("signed");
    lib.publish("p".into(), json!(event), 30_000, NOW + 5)
        .expect("publish");
    let frames = frames(&mut lib);
    let sent = frames
        .iter()
        .find(|f| f[0] == "EVENT")
        .expect("EVENT without reconnect");
    lib.frame_sent(RELAY, &sent.to_string(), true);
    lib.message(
        RELAY,
        &json!(["OK", event.id, true, "stored"]).to_string(),
        NOW + 6,
    );
    assert!(
        lib.output()
            .iter()
            .any(|m| m["t"] == "published" && m["result"]["relays"][0]["ok"] == true)
    );
    lib.effects();
    lib.tick(NOW + 4 + IDLE_LEASE_MS);
    assert!(
        lib.effects()
            .iter()
            .any(|e| matches!(e, Effect::Disconnect(url) if url == RELAY))
    );
}

#[test]
fn library_hot_verifier_rejects_bad_signatures_and_ids_before_eose() {
    let mut lib = LibraryNetwork::default();
    lib.configure(vec![RELAY.into()], NOW).expect("configure");
    lib.effects();
    lib.connected(RELAY, NOW + 1);
    lib.subscribe("s".into(), vec![json!({"kinds":[1],"limit":20})], NOW + 2)
        .expect("subscribe");
    let req = frames(&mut lib)
        .into_iter()
        .find(|f| f[0] == "REQ")
        .expect("REQ");
    let key = generate_secret_key();
    for i in 0..12 {
        let event = finalize_event(
            &EventTemplate {
                pubkey: None,
                created_at: i,
                kind: 1,
                tags: vec![],
                content: format!("{i}"),
            },
            &key,
        )
        .expect("signed");
        let mut bad = event.clone();
        bad.sig = "0".repeat(128);
        lib.message(
            RELAY,
            &json!(["EVENT", req[1], bad]).to_string(),
            NOW + 3 + i,
        );
        bad = event.clone();
        bad.content.push('!');
        lib.message(
            RELAY,
            &json!(["EVENT", req[1], bad]).to_string(),
            NOW + 3 + i,
        );
        assert!(lib.output().is_empty());
        lib.message(
            RELAY,
            &json!(["EVENT", req[1], event]).to_string(),
            NOW + 3 + i,
        );
        let output = lib.output();
        assert_eq!(output.len(), 1);
        assert_eq!(output[0]["event"], json!(event));
    }
    lib.message(RELAY, &json!(["EOSE", req[1]]).to_string(), NOW + 20);
    assert_eq!(lib.output(), vec![json!({"t":"eose","sub":"s"})]);
    assert_eq!(
        serde_json::from_str::<Vec<NostrEvent>>(&lib.snapshot())
            .expect("cache")
            .len(),
        12
    );
}

#[test]
fn application_network_does_not_warm_unused_configured_sockets() {
    let mut net = Network::default();
    net.configure(vec![RELAY.into()], NOW);
    net.tick(NOW);
    assert!(
        !net.drain_effects()
            .iter()
            .any(|e| matches!(e, Effect::Connect(_)))
    );
}

#[test]
fn direct_warm_reads_do_not_wait_for_app_pacing_but_respect_relay_cooldown() {
    let mut lib = LibraryNetwork::default();
    lib.configure(vec![RELAY.into()], NOW).expect("configure");
    lib.effects();
    lib.connected(RELAY, NOW + 1);
    lib.subscribe("seed".into(), vec![json!({"kinds":[1],"limit":0})], NOW + 2)
        .expect("seed");
    let req = frames(&mut lib)
        .into_iter()
        .find(|f| f[0] == "REQ")
        .expect("seed REQ");
    lib.message(RELAY, &json!(["EOSE", req[1]]).to_string(), NOW + 3);
    lib.unsubscribe("seed", NOW + 4);
    lib.effects();
    lib.subscribe("timeline".into(), vec![json!({"kinds":[1]})], NOW + 5)
        .expect("timeline");
    assert!(frames(&mut lib).iter().any(|f| f[0] == "REQ"));
    lib.net.cool_down(RELAY, NOW + 6);
    lib.subscribe("limited".into(), vec![json!({"kinds":[2]})], NOW + 7)
        .expect("limited");
    assert!(!frames(&mut lib).iter().any(|f| f[0] == "REQ"));
}

#[test]
fn timer_resume_probes_and_replays_a_stale_library_socket() {
    let mut lib = LibraryNetwork::default();
    lib.configure(vec![RELAY.into()], NOW).expect("configure");
    lib.effects();
    lib.connected(RELAY, NOW + 1);
    lib.subscribe("s".into(), vec![json!({"kinds":[1],"limit":0})], NOW + 2)
        .expect("subscribe");
    let req = frames(&mut lib)
        .into_iter()
        .find(|frame| frame[0] == "REQ")
        .expect("subscription REQ");
    lib.message(RELAY, &json!(["EOSE", req[1]]).to_string(), NOW + 3);
    assert_eq!(lib.output(), vec![json!({"t":"eose","sub":"s"})]);

    let suspended = NOW + 60_000;
    lib.timer_tick(suspended, NOW + 3);
    assert!(frames(&mut lib).is_empty());
    let resumed = suspended + 100;
    lib.timer_tick(resumed, suspended);
    assert!(frames(&mut lib).iter().any(|frame| {
        frame[0] == "REQ" && frame[1].as_str().is_some_and(|id| id.starts_with("wake"))
    }));
    let deadline = lib.net.next_wake_deadline().expect("probe deadline");
    lib.timer_tick(deadline, resumed);
    let effects = lib.effects();
    assert!(
        effects
            .iter()
            .any(|effect| matches!(effect, Effect::Disconnect(url) if url == RELAY))
    );
    assert!(
        effects
            .iter()
            .any(|effect| matches!(effect, Effect::Connect(url) if url == RELAY))
    );
    lib.connected(RELAY, deadline + 1);
    let replay = frames(&mut lib)
        .into_iter()
        .find(|frame| frame[0] == "REQ")
        .expect("replayed subscription REQ");
    assert_ne!(req[1], replay[1]);
    assert_eq!(req[2], replay[2]);
    lib.message(RELAY, &json!(["EOSE", replay[1]]).to_string(), deadline + 2);
    assert!(
        lib.output().is_empty(),
        "a recovered subscription reports EOSE once"
    );
}

#[path = "network_library_details_test.rs"]
mod details;

#[path = "network_library_budget_test.rs"]
mod budgets;
