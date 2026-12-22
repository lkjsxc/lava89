use super::*;

#[test]
fn a_press_is_asked_beside_four_live_reads() {
    for (max, refused, asked) in [(4, false, 1), (3, false, 0), (4, true, 0)] {
        let mut e = engine(&[A]);
        e.network.relays.get_mut(A).expect("relay").max_reqs = max;
        let wants = (0..4)
            .map(|i| {
                let filter = lava89_protocol::NostrFilter {
                    authors: Some(vec![account()]),
                    kinds: Some(vec![30_000 + i]),
                    limit: Some(1),
                    ..Default::default()
                };
                (format!("live-{i}"), filter, Default::default())
            })
            .collect();
        e.network.plan(wants, &e.store, NOW + 1);
        for r in e.network.requests.values_mut() {
            r.ready_at = NOW;
        }
        // A relay is sent one read each 100 ms.
        for i in 0..=max as u64 {
            e.network.tick_with_store(NOW + 100 * i, Some(&e.store));
        }
        assert_eq!(e.network.open_wires()[A], max);
        e.network.drain_effects();
        if refused {
            e.network.relays.get_mut(A).expect("relay").capacity = Some((4, NOW + 20_000));
        }
        e.start_follow_care(1, request("r", ReadMode::Probe), NOW + 600);
        e.network.tick_with_store(NOW + 600, Some(&e.store));
        assert_eq!(requests(&mut e).len(), asked, "{max} {refused}");
        assert_eq!(e.network.open_wires()[A], max + asked);
    }
}

#[test]
fn a_press_dials_closed_relays_waits_six_seconds_and_lets_them_go() {
    let writer = "wss://writer.test/";
    let mut e = engine(&[A]);
    let usual = ["wss://usual.test/", "wss://dead.test/", B].map(String::from);
    e.configure_note_routes(None, None, None, Some(usual.to_vec()));
    e.network.configured_reads.insert(B.into(), false);
    let ada = lava89_protocol::public_key_from_secret_hex(&"02".repeat(32)).expect("Ada");
    e.store
        .insert(sign("02", 10002, 800, vec![tag("r", writer)], ""), None);
    e.store
        .insert(sign("01", 3, 900, vec![tag("p", &ada)], ""), None);
    let begun = states(e.start_follow_care(1, request("r", ReadMode::Probe), NOW));
    assert_eq!(begun[0]["update"]["planned"]["selectedRelays"], 4);
    assert_eq!(begun[0]["update"]["planned"]["outsideRelays"], 3);
    e.tick(NOW);
    let effects = e.network.drain_effects();
    let dialed: Vec<_> = effects
        .iter()
        .filter_map(|x| match x {
            Effect::Connect(url) => Some(url.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(dialed, ["wss://dead.test/", "wss://usual.test/", writer]);
    for x in &effects {
        if let Effect::Send(url, data) = x {
            e.network.care_send_result(url, data, true);
        }
    }
    e.network.relay_opened(writer, NOW + 1);
    e.network.relay_opened("wss://usual.test/", NOW + 1);
    e.tick(NOW + 1);
    let wires = requests(&mut e);
    assert_eq!(wires.len(), 2);
    let old = list(700, 5);
    row(&mut e, writer, &wires[writer], &old);
    for (url, wire) in &wires {
        eose(&mut e, url, wire);
    }
    eose(&mut e, A, "fc-1-0");
    e.tick(NOW + 2);
    // Answers are held until every relay settles, so the dial limit bounds the wait.
    poll(&mut e, NOW + 2);
    assert_eq!(e.follow_care_deadline(), Some(NOW + 6_000));
    let end = poll(&mut e, NOW + 6_000);
    assert_eq!(terminal(&end)["kind"], "partial");
    assert_eq!(observation(&end, writer)["snapshot"], old.id);
    assert!(e.network.care.is_none());
    e.tick(NOW + 6_001);
    for url in ["wss://dead.test/", "wss://usual.test/", writer] {
        assert!(!e.network.relays.contains_key(url), "{url} is let go");
    }
}
