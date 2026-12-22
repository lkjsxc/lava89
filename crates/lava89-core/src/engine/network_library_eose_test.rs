//! Library EOSE depends on the current pages owned by each subscription.
use super::*;

const SECOND: &str = "wss://second.test/";

fn network() -> LibraryNetwork {
    let mut lib = LibraryNetwork::default();
    lib.configure(vec![RELAY.into(), SECOND.into()], NOW)
        .expect("relays");
    lib
}

fn subscribe(lib: &mut LibraryNetwork, id: &str, now: u64) {
    lib.subscribe(
        id.into(),
        vec![json!({"kinds":[1]}), json!({"kinds":[2]})],
        now,
    )
    .expect("subscribe");
}

fn check_against_original(lib: &mut LibraryNetwork) {
    let mut expected = Vec::new();
    let mut completed = BTreeSet::new();
    for (id, state) in &lib.subs {
        let answered = lib
            .net
            .requests
            .values()
            .filter(|r| r.members.contains(id))
            .all(|r| r.page_eose);
        if !state.eose && answered {
            expected.push(json!({"t":"eose", "sub":id}));
        }
        if state.eose || answered {
            completed.insert(id.clone());
        }
    }
    lib.emit_eose();
    assert_eq!(lib.output(), expected);
    for (id, state) in &lib.subs {
        assert_eq!(state.eose, completed.contains(id));
    }
    lib.emit_eose();
    assert!(lib.output().is_empty());
}

#[test]
fn current_page_membership_matches_per_owner_predicate() {
    for count in [0, 1, 8, 40] {
        let mut lib = network();
        for i in (0..count).rev() {
            subscribe(&mut lib, &format!("s{i}"), NOW);
        }
        assert!(lib.output().is_empty());
        assert_eq!(lib.net.requests.len(), 4 * count);
        // Synthetic shared, stale and absent owners. Keep other flags independent.
        for (i, r) in lib.net.requests.values_mut().enumerate() {
            if r.members.contains("s3") {
                r.members.clear();
            }
            r.members.insert("unrelated".into());
            if i == 0 {
                r.members.extend(["s0".into(), "s1".into()]);
            }
        }
        for step in 0..8 {
            for (i, state) in lib.subs.values_mut().enumerate() {
                state.eose = step == 7 || (step == 5 && i % 2 == 0);
            }
            for (i, r) in lib.net.requests.values_mut().enumerate() {
                r.page_eose = match step {
                    0 => false,
                    1 => i > 0,
                    2 => i % 3 != 0,
                    3 => i + 1 < count * 4,
                    4 => r.members.len() > 1,
                    _ => true,
                };
                r.eose = !r.page_eose;
            }
            check_against_original(&mut lib);
        }
        lib.net.requests.clear();
        for state in lib.subs.values_mut() {
            state.eose = false;
        }
        check_against_original(&mut lib);
    }
}

fn requests(lib: &mut LibraryNetwork) -> Vec<(String, String)> {
    let mut wires = Vec::new();
    for effect in lib.effects() {
        if let Effect::Send(relay, text) = effect {
            let frame: Value = serde_json::from_str(&text).expect("relay frame");
            if frame[0] == "REQ" {
                wires.push((relay, json!(["EOSE", frame[1]]).to_string()));
            }
        }
    }
    wires
}

#[test]
fn each_owner_waits_for_both_filters_on_both_relays() {
    let mut lib = network();
    for relay in lib.net.relays.values_mut() {
        relay.max_filters = 1;
    }
    lib.connected(RELAY, NOW);
    lib.connected(SECOND, NOW);
    subscribe(&mut lib, "b", NOW + 1);
    let b = requests(&mut lib);
    subscribe(&mut lib, "a", NOW + 2);
    let a = requests(&mut lib);
    for wires in [&b, &a] {
        assert_eq!(wires.len(), 4);
        assert_eq!(wires.iter().filter(|(r, _)| r == RELAY).count(), 2);
        for (relay, text) in &wires[..3] {
            lib.message(relay, text, NOW + 3);
            assert!(lib.output().is_empty());
        }
    }
    for (id, (relay, text), now) in [("b", &b[3], NOW + 4), ("a", &a[3], NOW + 5)] {
        lib.message(relay, text, now);
        assert_eq!(lib.output(), vec![json!({"t":"eose","sub":id})]);
        lib.message(relay, text, now);
        assert!(lib.output().is_empty());
    }
    lib.disconnected(RELAY, NOW + 6);
    lib.connected(RELAY, NOW + 7);
    let replay = requests(&mut lib);
    assert!(!replay.is_empty());
    for (relay, text) in replay {
        lib.message(&relay, &text, NOW + 8);
    }
    assert!(lib.output().is_empty());
}

#[test]
fn reconfiguration_and_removal_use_only_current_owners() {
    let mut lib = network();
    lib.connected(RELAY, NOW);
    subscribe(&mut lib, "removed", NOW + 1);
    subscribe(&mut lib, "kept", NOW + 2);
    let old = requests(&mut lib);
    assert!(!old.is_empty());
    lib.unsubscribe("removed", NOW + 3);
    lib.configure(vec![SECOND.into()], NOW + 4)
        .expect("replace");
    for (relay, text) in old {
        lib.message(&relay, &text, NOW + 5);
    }
    assert!(lib.output().is_empty());
    lib.configure(vec![], NOW + 6).expect("empty");
    assert_eq!(lib.output(), vec![json!({"t":"eose","sub":"kept"})]);
    lib.configure(vec![RELAY.into()], NOW + 7).expect("restore");
    lib.configure(vec![], NOW + 8).expect("empty");
    assert!(lib.output().is_empty());
    subscribe(&mut lib, "empty", NOW + 9);
    assert_eq!(lib.output(), vec![json!({"t":"eose","sub":"empty"})]);
}

#[test]
fn final_page_completes_after_event_and_before_due_publication() {
    let mut lib = LibraryNetwork::default();
    lib.configure(vec![RELAY.into()], NOW).expect("relay");
    lib.connected(RELAY, NOW);
    lib.subscribe("a".into(), vec![json!({"kinds":[1]})], NOW + 1)
        .expect("subscribe");
    let wire = frames(&mut lib)
        .into_iter()
        .find(|f| f[0] == "REQ")
        .expect("REQ");
    let event = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 1,
            kind: 1,
            tags: vec![],
            content: "ordered".into(),
        },
        &generate_secret_key(),
    )
    .expect("signed");
    lib.message(
        RELAY,
        &json!(["EVENT", wire[1], event]).to_string(),
        NOW + 2,
    );
    lib.publish("p".into(), json!(event), 30_000, NOW + 3)
        .expect("publish");
    lib.message(RELAY, &json!(["EOSE", wire[1]]).to_string(), NOW + 30_003);
    let output = lib.output();
    assert_eq!(output.len(), 3);
    assert_eq!(output[0], json!({"t":"event","sub":"a","event":event}));
    assert_eq!(output[1], json!({"t":"eose","sub":"a"}));
    assert_eq!(output[2]["t"], "published");
    assert_eq!(output[2]["req"], "p");
}
