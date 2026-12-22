use super::*;

#[test]
fn no_matching_row_is_distinct_from_a_signed_empty_list() {
    let mut e = engine(&[A, B]);
    let cache = start(&mut e);
    assert_eq!(cache[0]["update"]["cohortBase"]["kind"], "notRetained");
    let wires = requests(&mut e);
    row(&mut e, A, &wires[A], &sign("01", 3, 900, vec![], ""));
    eose(&mut e, A, &wires[A]);
    eose(&mut e, B, &wires[B]);
    e.tick(NOW + 2);
    let result = poll(&mut e, NOW + 2);
    assert_eq!(terminal(&result)["kind"], "completeBounded");
    assert_eq!(observation(&result, A)["status"]["kind"], "eoseVerified");
    assert_eq!(observation(&result, B)["status"]["kind"], "eoseNoMatching");
    assert_eq!(chunks(&result).len(), 1);
    assert_eq!(chunks(&result)[0]["members"], json!([]));
}

#[test]
fn excess_is_partial_and_lower_signed_id_wins_a_timestamp_tie() {
    let mut e = engine(&[A, B]);
    start(&mut e);
    let wires = requests(&mut e);
    let mut events = [list(910, 1), list(910, 2)];
    events.sort_by_key(|event| event.id.clone());
    for (i, url) in [A, B].into_iter().enumerate() {
        row(&mut e, url, &wires[url], &events[i]);
        row(&mut e, url, &wires[url], &events[1 - i]);
        row(&mut e, url, &wires[url], &list(920, 3));
        eose(&mut e, url, &wires[url]);
    }
    e.tick(NOW + 2);
    let rows = poll(&mut e, NOW + 2);
    assert_eq!(terminal(&rows)["kind"], "partial");
    for url in [A, B] {
        let o = observation(&rows, url);
        assert_eq!(o["verifiedCount"], 2);
        assert_eq!(o["status"]["reason"], "excessRows");
        assert_eq!(o["snapshot"], events[0].id);
    }
}

#[test]
fn closed_timeout_loss_and_malformed_never_become_empty_eose() {
    for reason in ["closed", "timeout", "queueLoss", "malformed"] {
        let mut e = engine(&[A, B]);
        start(&mut e);
        let wires = requests(&mut e);
        let event = list(900, 2);
        row(&mut e, A, &wires[A], &event);
        eose(&mut e, A, &wires[A]);
        match reason {
            "closed" => frame(&mut e, B, json!(["CLOSED", wires[B], "error"])),
            "queueLoss" => {
                let bytes = e.queue_bytes;
                e.queue_bytes = crate::engine::ingest::MAX_VERIFY_QUEUE_BYTES;
                row(&mut e, B, &wires[B], &list(910, 1));
                e.queue_bytes = bytes;
                eose(&mut e, B, &wires[B]);
            }
            "malformed" => {
                assert!(e.network.message(B, "[", NOW + 1).is_none());
                eose(&mut e, B, &wires[B]);
            }
            _ => {
                row(&mut e, B, &wires[A], &event);
                eose(&mut e, B, &wires[A]);
                eose(&mut e, B, "fc-0-1");
            }
        }
        e.tick(NOW + 2);
        let result = poll(&mut e, NOW + 15_000);
        assert_eq!(terminal(&result)["kind"], "partial");
        assert_eq!(observation(&result, A)["snapshot"], event.id);
        assert_eq!(observation(&result, B)["status"]["reason"], reason);
        assert!(e.network.open_wires().is_empty());
        assert!(e.follow_care_deadline().is_none());
        assert!(requests(&mut e).is_empty());
    }
}

#[test]
fn twenty_connected_public_relays_get_one_attempt_each_six_at_once() {
    let urls: Vec<_> = (0..22).map(|i| format!("wss://r{i:02}.test/")).collect();
    let mut relays: Vec<_> = urls.iter().map(String::as_str).collect();
    relays.extend(["wss://localhost/", "wss://other.test/"]);
    let mut e = engine(&relays);
    e.network.relays.get_mut(&urls[19]).expect("relay").online = false;
    e.network
        .relays
        .get_mut(&urls[20])
        .expect("relay")
        .auth_required = true;
    e.network.configured_reads.insert(urls[21].clone(), false);
    e.network.configured_reads.remove("wss://other.test/");
    e.network.relays.remove(&urls[21]);
    let more = ["wss://more1.test/", "wss://more2.test/"];
    let hints = urls[..21].iter().map(String::as_str);
    let hints = hints.chain(["wss://other.test/"]).chain(more);
    e.network
        .configure_hints(hints.map(String::from).collect(), NOW);
    for url in more {
        e.network.relay_opened(url, NOW);
    }
    e.network.drain_effects();
    let start = start(&mut e);
    let planned = &start[0]["update"]["planned"];
    assert_eq!(planned["eligibleRelays"], 22);
    assert_eq!(planned["selectedRelays"], 20);
    assert_eq!(planned["outsideRelays"], 3);
    assert_eq!(planned["omitted"], 2);
    assert_eq!(
        planned["skipped"],
        json!({"offline":1,"blocked":2,"disabled":1,"unconfigured":0})
    );
    let mut seen = HashSet::new();
    for (i, count) in [6, 6, 6, 2].into_iter().enumerate() {
        let wires = requests(&mut e);
        assert_eq!(wires.len(), count);
        assert_eq!(e.network.open_wires().len(), count);
        for (relay, wire) in wires {
            assert!(seen.insert(relay.clone()));
            eose(&mut e, &relay, &wire);
        }
        e.tick(NOW + 2 + i as u64);
    }
    // The reader's own relays come first; one place is left for another.
    assert!(urls[..19].iter().all(|url| seen.contains(url)));
    let result = poll(&mut e, NOW + 10);
    assert_eq!(terminal(&result)["kind"], "partial");
    let progress = &result.last().expect("end")["update"]["progress"];
    assert_eq!(progress["skipped"], planned["skipped"]);
    assert_eq!(progress["sentFilters"], 20);
    assert!(
        !serde_json::to_string(&(start, result))
            .expect("wire")
            .contains("localhost")
    );
    assert!(requests(&mut e).is_empty());
}

#[test]
fn occupied_capacity_or_verification_pressure_cannot_force_a_request() {
    let mut e = engine(&[A]);
    e.network.relays.get_mut(A).expect("relay").capacity = Some((0, NOW + 20_000));
    start(&mut e);
    assert!(requests(&mut e).is_empty());
    e.network.relays.get_mut(A).expect("relay").capacity = None;
    e.network.verifying = true;
    e.network.tick_with_store(NOW + 10, Some(&e.store));
    assert!(requests(&mut e).is_empty());
    let result = poll(&mut e, NOW + 15_000);
    assert_eq!(observation(&result, A)["status"]["reason"], "capacity");
    assert_eq!(terminal(&result)["kind"], "partial");
}

/// Four live reads never give a slot back on the reader's own relay.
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
fn ordinary_reader_reclaims_the_only_physical_slot_before_dispatch() {
    for drained in [true, false] {
        check_yield(drained);
    }
}

fn check_yield(drained: bool) {
    let mut e = engine(&[A]);
    e.network.relays.get_mut(A).expect("relay").max_reqs = 1;
    start(&mut e);
    let wires = drained.then(|| requests(&mut e));
    let filter = lava89_protocol::NostrFilter {
        authors: Some(vec![account()]),
        kinds: Some(vec![10002]),
        limit: Some(1),
        ..Default::default()
    };
    e.network.plan(
        vec![("profile".into(), filter, Default::default())],
        &e.store,
        NOW + 1,
    );
    let ready = e
        .network
        .requests
        .values()
        .map(|r| r.ready_at)
        .min()
        .expect("planned reader");
    let at = (NOW + 2).max(ready);
    assert!(at < NOW + 15_000);
    e.network.tick_with_store(at, Some(&e.store));
    let frames: Vec<Value> = e
        .network
        .drain_effects()
        .into_iter()
        .filter_map(|effect| {
            let Effect::Send(_, text) = effect else {
                return None;
            };
            Some(serde_json::from_str(&text).expect("sent"))
        })
        .collect();
    assert_eq!(frames.len(), 1 + usize::from(drained), "{frames:?}");
    if let Some(wires) = wires {
        assert_eq!(frames[0], json!(["CLOSE", wires[A]]));
    }
    let last = frames.last().expect("ordinary");
    assert_eq!(last[0], "REQ");
    assert_eq!(last[2]["kinds"], json!([10002]));
    let result = poll(&mut e, at + 1);
    assert_eq!(observation(&result, A)["status"]["reason"], "capacity");
    assert_eq!(e.network.open_wires()[A], 1);
    assert_eq!(
        result.last().expect("end")["update"]["progress"]["sentFilters"],
        u32::from(drained)
    );
}

#[test]
fn socket_deadline_discards_pending_rows_even_after_eose() {
    let mut e = engine(&[A]);
    start(&mut e);
    let wires = requests(&mut e);
    let event = list(900, 2);
    row(&mut e, A, &wires[A], &event);
    eose(&mut e, A, &wires[A]);
    assert_eq!(e.queue.len(), 1);
    let result = poll(&mut e, NOW + 15_000);
    assert_eq!(observation(&result, A)["status"]["reason"], "timeout");
    assert!(e.queue.is_empty());
    e.tick(NOW + 15_001);
    assert!(e.store.lease(&event.id).is_none());
    assert_eq!(e.pending.len(), 0);
    assert!(e.poll_follow_care(NOW + 15_002).is_empty());
}
