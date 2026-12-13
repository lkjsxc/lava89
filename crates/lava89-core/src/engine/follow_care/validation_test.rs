use super::*;

#[test]
fn invalid_rows_taint_eose_even_when_the_id_is_known() {
    let canonical = list(900, 1);
    let mut altered = canonical.clone();
    altered.content = "edited".into();
    let mut signature = canonical.clone();
    signature.sig = "00".repeat(64);
    let mut wrong_id = list(950, 2);
    wrong_id.id = "00".repeat(32);
    let cases = [
        (altered, "invalidSignature"),
        (signature, "invalidSignature"),
        (wrong_id, "invalidSignature"),
        (sign("02", 3, 901, vec![], ""), "malformed"),
        (sign("01", 1, 901, vec![], ""), "malformed"),
        (sign("01", 3, 901, vec![tag("p", "bad")], ""), "malformed"),
        (list(1001, 1), "malformed"),
        (
            sign("01", 3, 901, vec![tag("expiration", "never")], ""),
            "malformed",
        ),
        (
            sign("01", 3, 901, vec![tag("expiration", "999")], ""),
            "deletedOrExpired",
        ),
        (sign("01", 3, 901, vec![tag("x", ""); 4097], ""), "oversize"),
        (
            sign("01", 3, 901, vec![], &"x".repeat(512 * 1024)),
            "oversize",
        ),
    ];
    for (event, reason) in cases {
        let mut e = engine(&[A]);
        e.store.insert(canonical.clone(), None);
        start(&mut e);
        let wires = requests(&mut e);
        row(&mut e, A, &wires[A], &event);
        eose(&mut e, A, &wires[A]);
        e.tick(NOW + 2);
        let result = poll(&mut e, NOW + 2);
        assert_eq!(terminal(&result)["kind"], "partial");
        assert!(chunks(&result).is_empty());
        assert_eq!(observation(&result, A)["status"]["reason"], reason);
        assert_eq!(e.pending.len(), 0);
    }
}

#[test]
fn deletion_and_expiration_are_rechecked_after_verification_even_for_unindexed_ids() {
    for mode in ["id", "coordinate", "expiration", "other-author"] {
        let mut e = engine(&[A, B]);
        let event = sign("01", 3, 900, vec![tag("expiration", "1001")], "");
        e.store.insert(list(980, 1), None);
        start(&mut e);
        let wires = requests(&mut e);
        row(&mut e, A, &wires[A], &event);
        eose(&mut e, A, &wires[A]);
        e.tick(NOW + 2);
        assert!(chunks(&poll(&mut e, NOW + 2)).is_empty());
        if mode != "expiration" {
            let target = if mode == "coordinate" {
                tag("a", &format!("3:{}:", account()))
            } else {
                tag("e", &event.id)
            };
            let key = if mode == "other-author" { "02" } else { "01" };
            e.store.insert(sign(key, 5, 910, vec![target], ""), None);
        }
        eose(&mut e, B, &wires[B]);
        let result = poll(
            &mut e,
            if mode == "expiration" {
                NOW + 1000
            } else {
                NOW + 3
            },
        );
        if mode == "other-author" {
            assert_eq!(observation(&result, A)["snapshot"], event.id);
        } else {
            assert_eq!(
                observation(&result, A)["status"]["reason"],
                "deletedOrExpired",
                "{mode}"
            );
            assert!(chunks(&result).is_empty());
        }
        assert!(e.store.lease(&event.id).is_none());
    }
}

#[test]
fn cache_redacts_muted_keys_deduplicates_and_never_exports_raw_fields() {
    let mut e = engine(&[]);
    let muted = "ab".repeat(32);
    let mut tags: Vec<_> = (1..=129).map(|n| tag("p", &format!("{n:064x}"))).collect();
    tags.extend([tag("p", &muted), tags[0].clone(), tag("t", "private-hint")]);
    e.store
        .insert(sign("01", 3, 900, tags, "opaque-content"), None);
    e.store
        .insert(sign("01", 10000, 900, vec![tag("p", &muted)], ""), None);
    let rows = states(e.start_follow_care(1, request("a", ReadMode::CacheOnly), NOW));
    let json = serde_json::to_string(&rows).expect("serialized");
    for forbidden in [&muted, "opaque-content", "private-hint", "\"sig\""] {
        assert!(!json.contains(forbidden));
    }
    let parts = chunks(&rows);
    assert_eq!(parts.len(), 2);
    assert_eq!(parts[0]["snapshot"]["redacted"], true);
    assert_eq!(parts[0]["snapshot"]["distinctMembers"], 130);
    assert_eq!(parts[0]["members"].as_array().expect("keys").len(), 128);
    assert_eq!(parts[1]["offset"], 128);
    assert_eq!(parts[1]["last"], true);
    assert!(e.network.drain_effects().is_empty());
}

#[test]
fn serialized_limit_rolls_back_whole_chunks_and_keeps_terminal() {
    let tags = (0..4096).map(|i| tag("p", &format!("{i:064x}"))).collect();
    let list = sign("01", 3, 900, tags, "");
    let urls: Vec<_> = (0..6)
        .map(|i| format!("wss://r{i}.test/{}", "p".repeat(225)))
        .collect();
    let mut e = engine(&urls.iter().map(String::as_str).collect::<Vec<_>>());
    e.store.insert(list.clone(), None);
    let mut rows =
        states(e.start_follow_care(1, request(&"\u{1}".repeat(64), ReadMode::Probe), NOW));
    e.tick(NOW);
    for i in 0..3 {
        let wires = requests(&mut e);
        assert_eq!(wires.len(), 2);
        for (relay, wire) in wires {
            row(&mut e, &relay, &wire, &list);
            eose(&mut e, &relay, &wire);
        }
        e.tick(NOW + 2 + i);
    }
    rows.extend(poll(&mut e, NOW + 10));
    let bytes: usize = rows
        .iter()
        .map(|x| serde_json::to_vec(x).expect("message").len())
        .sum();
    assert!(bytes <= 2 * 1024 * 1024);
    assert_eq!(terminal(&rows)["kind"], "partial");
    assert_eq!(chunks(&rows).len() % 32, 0);
    assert!(
        rows.iter()
            .any(|r| r["update"]["observation"]["status"]["reason"] == "oversize")
    );
    assert!(e.network.care.is_none());
}

#[test]
fn malformed_cached_list_is_rejected_as_a_whole() {
    let mut e = engine(&[]);
    e.store.insert(
        sign(
            "01",
            3,
            900,
            vec![tag("p", &account()), vec!["p".into()]],
            "",
        ),
        None,
    );
    let result = states(e.start_follow_care(1, request("a", ReadMode::CacheOnly), NOW));
    assert_eq!(result[0]["update"]["cohortBase"]["kind"], "rejected");
    assert_eq!(terminal(&result)["kind"], "partial");
    assert!(chunks(&result).is_empty());
}

#[test]
fn queue_pressure_yields_to_an_independent_ordinary_delivery() {
    let mut e = engine(&[A]);
    start(&mut e);
    let wires = requests(&mut e);
    row(&mut e, A, &wires[A], &list(900, 1));
    let diagnostic = e.queue_bytes;
    e.queue_bytes = crate::engine::ingest::MAX_VERIFY_QUEUE_BYTES;
    let ordinary = list(950, 2);
    e.enqueue(B.into(), ordinary.clone());
    assert_eq!(e.queue.len(), 1);
    assert_eq!(e.dropped, 0);
    e.queue_bytes -= crate::engine::ingest::MAX_VERIFY_QUEUE_BYTES - diagnostic;
    eose(&mut e, A, &wires[A]);
    e.tick(NOW + 2);
    let result = poll(&mut e, NOW + 2);
    assert_eq!(observation(&result, A)["status"]["reason"], "queueLoss");
    assert_eq!(e.queue_bytes, 0);
    assert!(e.store.lease(&ordinary.id).is_some());
    assert_eq!(e.pending.len(), 1);
}

#[test]
fn diagnostic_head_yields_under_storage_pressure_without_blocking_smaller_ordinary_rows() {
    let mut e = engine(&[A]);
    start(&mut e);
    let wires = requests(&mut e);
    let large = sign("01", 3, 900, vec![], &"x".repeat(300 * 1024));
    let ordinary = list(950, 1);
    row(&mut e, A, &wires[A], &large);
    eose(&mut e, A, &wires[A]);
    e.enqueue(B.into(), ordinary.clone());

    // Reuse one compact lease to charge the real byte budget without
    // allocating a queue full of independent payloads.
    let filler = sign("02", 1, 800, vec![], &"x".repeat(128 * 1024));
    e.store.insert(filler.clone(), None);
    let lease = e.store.lease(&filler.id).expect("filler");
    while e.pending.can_admit(&large) {
        assert!(e.pending.push_lease(lease.clone()));
    }
    assert!(e.pending.can_admit(&ordinary));
    e.tick(NOW + 2);
    let result = poll(&mut e, NOW + 2);
    assert_eq!(observation(&result, A)["status"]["reason"], "queueLoss");
    assert_eq!(terminal(&result)["kind"], "partial");
    assert!(e.store.lease(&large.id).is_none());
    assert!(e.store.lease(&ordinary.id).is_some());
    assert!(e.queue.is_empty());
}
