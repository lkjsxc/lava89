use super::*;

#[test]
fn request_identity_and_throttles_are_independent_of_other_ports() {
    let mut e = engine(&[A]);
    e.care.generation = 1 << 53;
    e.care.epoch = 1 << 53;
    let first = start(&mut e);
    assert_eq!(first[0]["generation"], "9007199254740993");
    assert_eq!(first[0]["accountEpoch"], "9007199254740992");
    assert!(
        e.start_follow_care(1, request("r", ReadMode::Probe), NOW)
            .is_empty()
    );
    let busy = states(e.start_follow_care(2, request("r", ReadMode::Probe), NOW));
    assert_eq!(terminal(&busy)["error"], "busy");
    let other = states(e.start_follow_care(2, request("r", ReadMode::CacheOnly), NOW));
    assert_eq!(terminal(&other)["kind"], "completeBounded");
    assert!(e.cancel_follow_care(2, "r").is_empty());
    let busy = states(e.start_follow_care(1, request("s", ReadMode::CacheOnly), NOW + 999));
    assert_eq!(terminal(&busy)["error"], "busy");
    let replacement = states(e.start_follow_care(1, request("s", ReadMode::CacheOnly), NOW + 1000));
    assert_eq!(replacement[0]["update"]["outcome"]["kind"], "cancelled");
    assert_eq!(replacement[0]["generation"], first[0]["generation"]);
    assert_ne!(replacement[1]["generation"], first[0]["generation"]);
    assert_eq!(replacement[1]["sequence"], 0);
    assert!(e.cancel_follow_care(1, "r").is_empty());
    let busy = states(e.start_follow_care(1, request("p", ReadMode::Probe), NOW + 4999));
    assert_eq!(terminal(&busy)["error"], "busy");
    e.start_follow_care(1, request("p", ReadMode::Probe), NOW + 5000);
    let cancel = states(e.cancel_follow_care(1, "p"));
    assert_eq!(terminal(&cancel)["kind"], "cancelled");
    assert!(e.cancel_follow_care(1, "p").is_empty());
}

#[test]
fn no_late_effect_after_port_or_account_revocation() {
    for cause in [
        "cancel", "hide", "detach", "stop", "switch", "replace", "failed", "save", "remove",
    ] {
        let mut e = engine(&[A]);
        start(&mut e);
        let wires = requests(&mut e);
        let event = list(900, 2);
        row(&mut e, A, &wires[A], &event);
        assert_eq!(e.queue.len(), 1);
        let mut a = accounts();
        let epoch = e.care.epoch;
        match cause {
            "cancel" => {
                e.cancel_follow_care(1, "r");
            }
            "hide" => e.follow_care_hint(1, true, false),
            "save" => e.follow_care_hint(1, false, true),
            "detach" => e.detach_follow_care(1),
            "stop" => e.stop_follow_care(),
            "switch" => {
                let b = sign("02", 3, 901, vec![], "").pubkey;
                a.add("extension", Some(&b)).expect("B");
                e.follow_care_accounts(&a, false);
                a.use_account(&account()).expect("A");
                e.follow_care_accounts(&a, false);
                assert_eq!(e.care.epoch, epoch + 2);
            }
            "replace" => {
                a.add("extension", Some(&account())).expect("replace");
                e.follow_care_accounts(&a, false);
                assert_eq!(e.care.epoch, epoch + 1);
            }
            "remove" => {
                e.follow_care_accounts(&a, true);
                assert_eq!(e.care.epoch, epoch + 1);
            }
            _ => {
                e.follow_care_transition(true);
                let busy =
                    states(e.start_follow_care(2, request("b", ReadMode::CacheOnly), NOW + 1));
                assert_eq!(terminal(&busy)["error"], "busy");
                e.follow_care_transition(false);
                assert_eq!(e.care.epoch, epoch);
            }
        }
        assert!(e.network.care.is_none(), "{cause}");
        assert!(e.queue.is_empty());
        row(&mut e, A, &wires[A], &event);
        eose(&mut e, A, &wires[A]);
        e.tick(NOW + 2);
        if !matches!(cause, "cancel" | "detach" | "stop") {
            let loss = poll(&mut e, NOW + 2);
            assert_eq!(loss.len(), 1, "{cause}");
            assert_eq!(loss[0]["update"], json!({"kind":"revoked"}), "{cause}");
            assert_eq!(loss[0]["req"], "r");
            assert_eq!(loss[0]["accountEpoch"], epoch.to_string());
            assert_eq!(loss[0]["sequence"], 1);
        }
        assert!(e.poll_follow_care(NOW + 3).is_empty());
        assert_eq!(e.pending.len(), 0);
        assert!(e.store.lease(&event.id).is_none());
    }
}

#[test]
fn policy_change_aborts_undrained_sends_and_old_wire_cannot_satisfy_replacement() {
    let mut e = engine(&[A]);
    start(&mut e);
    e.store.insert(
        sign("01", 10000, 910, vec![tag("p", &"ba".repeat(32))], ""),
        None,
    );
    assert_eq!(
        poll(&mut e, NOW + 1)[0]["update"],
        json!({"kind":"revoked"})
    );
    assert!(requests(&mut e).is_empty());
    e.start_follow_care(1, request("new", ReadMode::Probe), NOW + 5000);
    e.tick(NOW + 5000);
    let wires = requests(&mut e);
    assert_ne!(wires[A], "fc-1-0");
    row(&mut e, A, "fc-1-0", &list(900, 1));
    eose(&mut e, A, "fc-1-0");
    assert!(e.queue.is_empty());
    assert_eq!(e.network.open_wires().len(), 1);
    eose(&mut e, A, &wires[A]);
    let result = poll(&mut e, NOW + 5002);
    assert_eq!(observation(&result, A)["status"]["kind"], "eoseNoMatching");
}

#[test]
fn unsupported_modes_and_reads_never_publish_sign_or_enqueue_disk_work() {
    let mut e = engine(&[A]);
    for query in [
        json!({"kind":"dormancy","mode":"probe","offset":0,"count":1,"expectedBase":"x"}),
        json!({"kind":"history","mode":"probeAndCaptureLocal","offset":0,"count":1}),
        json!({"kind":"recovery","mode":"restore"}),
        json!({"kind":"restore"}),
    ] {
        let input = json!({"t":"follow-care.start","query":query,"req":"a"});
        let Input::FollowCareStart(start) = serde_json::from_value(input).expect("start") else {
            panic!("wrong message");
        };
        let rows = states(e.start_follow_care(1, start, NOW));
        assert_eq!(terminal(&rows)["error"], "unsupported");
    }
    assert!(serde_json::from_value::<Input>(json!({"t":"follow-care.restore","req":"r"})).is_err());
    assert!(serde_json::from_value::<Input>(json!({"t":"follow-care.start","req":"r","query":{"kind":"recovery","mode":"probe","author":"other"}})).is_err());
    let input = json!({"t":"follow-care.cancel","req":"a"});
    assert!(matches!(
        serde_json::from_value::<Input>(input),
        Ok(Input::FollowCareCancel(_))
    ));
    e.follow_care_accounts(&Accounts::default(), true);
    let rows = states(e.start_follow_care(1, request("r", ReadMode::Probe), NOW));
    assert_eq!(terminal(&rows)["error"], "accountUnavailable");
    let mut a = Accounts::default();
    let npub = lava89_protocol::encode_npub(&account()).expect("npub");
    a.add("key", Some(&npub)).expect("read-only");
    e.follow_care_accounts(&a, false);
    let rows = states(e.start_follow_care(1, request("r", ReadMode::CacheOnly), NOW));
    assert_eq!(terminal(&rows)["kind"], "completeBounded");
    assert!(e.network.drain_effects().is_empty());
    assert!(e.network.publications.is_empty());
    assert_eq!(e.pending.len(), 0);
    assert!(e.queue.is_empty());
}

#[test]
fn admission_never_opens_sockets_or_replays_hidden_or_disabled_probes() {
    let mut e = engine(&[]);
    let result = states(e.start_follow_care(1, request("offline", ReadMode::Probe), NOW));
    assert_eq!(terminal(&result)["kind"], "partial");
    assert!(e.network.drain_effects().is_empty());
    let mut e = engine(&[A]);
    for (hidden, save) in [(true, false), (false, true)] {
        e.follow_care_hint(1, hidden, save);
        let result = states(e.start_follow_care(1, request("r", ReadMode::Probe), NOW));
        assert_eq!(terminal(&result)["error"], "restricted");
    }
    e.follow_care_hint(1, false, false);
    e.tick(NOW + 1);
    assert!(requests(&mut e).is_empty());
    let result = states(e.start_follow_care(1, request(&"x".repeat(65), ReadMode::Probe), NOW + 2));
    assert_eq!(terminal(&result)["error"], "invalid");
    assert_eq!(result[0]["req"], "");
}

#[test]
fn cancel_decrements_only_diagnostic_id_charges_and_preserves_promoted_rows() {
    let mut e = engine(&[A, B]);
    start(&mut e);
    let wires = requests(&mut e);
    let first = list(910, 1);
    let second = list(920, 2);
    let mut altered = first.clone();
    altered.content = "different candidate".into();
    let id = crate::store::compact::decode_id(&first.id);
    row(&mut e, A, &wires[A], &first);
    row(&mut e, B, &wires[B], &second);
    e.enqueue(A.into(), altered);
    e.enqueue(B.into(), second.clone());
    assert_eq!(e.queue.len(), 3);
    assert_eq!(e.queued_ids[&id], 2);
    e.cancel_follow_care(1, "r");
    assert_eq!(e.queue.len(), 2);
    assert_eq!(e.queued_ids[&id], 1);
    assert_eq!(
        e.queue_bytes,
        e.queue.iter().map(|q| q.bytes).sum::<usize>()
    );
    e.tick(NOW + 2);
    assert!(e.queue.is_empty() && e.queued_ids.is_empty());
    assert_eq!(e.queue_bytes, 0);
    assert!(e.store.lease(&first.id).is_none());
    assert!(e.store.lease(&second.id).is_some());
}
