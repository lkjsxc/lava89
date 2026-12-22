use super::*;

#[test]
fn finished_cache_and_live_or_finished_probe_revoke_once_per_attached_owner() {
    for cause in ["mute", "relay", "authority", "failed", "save", "auth"] {
        for finish in [false, true] {
            let mut e = engine(&[A]);
            e.store.insert(list(900, 2), None);
            let mut probe = start(&mut e);
            let wires = requests(&mut e);
            let cache = states(e.start_follow_care(2, request("r", ReadMode::CacheOnly), NOW + 1));
            assert_eq!(chunks(&cache).len(), 1);
            assert_eq!(chunks(&probe).len(), 1);
            assert_eq!(terminal(&cache)["kind"], "completeBounded");
            if finish {
                eose(&mut e, A, &wires[A]);
                probe.extend(poll(&mut e, NOW + 2));
                assert_eq!(terminal(&probe)["kind"], "completeBounded");
                assert!(e.follow_care_deadline().is_none());
            }
            match cause {
                "mute" => {
                    e.store.insert(
                        sign("01", 10000, 910, vec![tag("p", &format!("{:064x}", 2))], ""),
                        None,
                    );
                }
                "relay" => {
                    e.network.configured_reads.insert(A.into(), false);
                }
                "authority" => {
                    let mut next = accounts();
                    next.add("extension", Some(&account()))
                        .expect("replace signer");
                    e.follow_care_accounts(&next, false);
                }
                "failed" => {
                    e.follow_care_transition(true);
                    e.follow_care_transition(false);
                }
                "save" => e.network.optimizer.save_data = true,
                _ => frame(
                    &mut e,
                    A,
                    json!(["CLOSED", wires[A], "auth-required: private"]),
                ),
            }
            if cause == "auth" && finish {
                // A late CLOSED is ignored after release. Learn the gate via NIP-11 instead.
                e.network.mark_auth_required(A);
            }
            let batches = e.poll_follow_care(NOW + 3);
            assert_eq!(batches.len(), 2, "{cause} {finish}");
            for ((client, batch), (expected, data)) in
                batches.into_iter().zip([(1, probe), (2, cache)])
            {
                assert_eq!(client, expected);
                let rows = states(batch);
                assert_eq!(rows.len(), 1);
                let mut control = data[0].clone();
                control["sequence"] = json!(data.len());
                control["update"] = json!({"kind":"revoked"});
                assert_eq!(rows[0], control);
            }
            assert!(e.network.care.is_none());
            assert!(e.poll_follow_care(NOW + 4).is_empty());
            assert!(requests(&mut e).is_empty());
        }
    }
}

#[test]
fn close_detach_and_stop_suppress_pending_controls_after_finish() {
    for cause in ["close", "detach", "stop"] {
        let mut e = engine(&[]);
        e.start_follow_care(1, request("a", ReadMode::CacheOnly), NOW);
        e.follow_care_transition(true);
        match cause {
            "close" => assert!(e.cancel_follow_care(1, "a").is_empty()),
            "detach" => e.detach_follow_care(1),
            _ => e.stop_follow_care(),
        }
        assert!(e.poll_follow_care(NOW + 1).is_empty());
    }
}

#[test]
fn only_successful_socket_dispatch_counts_and_failed_attempt_never_retries() {
    let mut e = engine(&[A, B]);
    start(&mut e);
    let pending = poll(&mut e, NOW);
    assert_eq!(observation(&pending, A)["status"]["kind"], "queued");
    // No relay may complete a reserved REQ before the socket accepts it.
    eose(&mut e, A, "fc-1-0");
    let wires = dispatch(&mut e, Some(A));
    for relay in [A, B] {
        let duplicate = json!(["REQ", wires[relay], {}]).to_string();
        e.network.care_send_result(relay, &duplicate, true);
    }
    let dispatched = poll(&mut e, NOW + 1);
    assert_eq!(observation(&dispatched, B)["status"]["kind"], "sent");
    eose(&mut e, B, &wires[B]);
    let result = poll(&mut e, NOW + 2);
    assert_eq!(terminal(&result)["kind"], "partial");
    assert_eq!(observation(&result, A)["status"]["reason"], "closed");
    let progress = &result.last().expect("end")["update"]["progress"];
    assert_eq!(progress["scheduledFilters"], 2);
    assert_eq!(progress["sentFilters"], 1);
    assert_eq!(progress["terminalFilters"], 2);
    assert!(e.network.open_wires().is_empty());
    assert!(requests(&mut e).is_empty());
}

#[test]
fn auth_gate_revokes_without_revealing_private_route_or_signing() {
    let mut e = engine(&[A]);
    start(&mut e);
    let wires = requests(&mut e);
    frame(
        &mut e,
        A,
        json!(["CLOSED", wires[A], "auth-required: private"]),
    );
    frame(&mut e, A, json!(["AUTH", "challenge"]));
    assert!(
        e.network
            .next_auth(&[account()], Some(&account()), NOW + 2)
            .is_none()
    );
    let result = poll(&mut e, NOW + 2);
    assert_eq!(result.len(), 1);
    assert_eq!(result[0]["update"], json!({"kind":"revoked"}));
    assert!(e.network.open_wires().is_empty());
    assert!(e.network.drain_effects().is_empty());
}

#[test]
fn finished_scope_tracks_decrypted_and_previewed_mutes_without_a_new_public_list() {
    use crate::engine::action_window::{Request, edit::Edit};
    let mut e = engine(&[]);
    let mute = sign("01", 10000, 900, vec![], "");
    e.store.insert(mute.clone(), None);
    let open = |e: &mut Engine, id, at| {
        let rows = states(e.start_follow_care(1, request(id, ReadMode::CacheOnly), at));
        assert_eq!(terminal(&rows)["kind"], "completeBounded");
        assert!(e.poll_follow_care(at).is_empty());
    };
    open(&mut e, "before", NOW);
    e.private_lists
        .insert(mute.id, vec![tag("word", "private")]);
    assert_eq!(
        poll(&mut e, NOW + 1)[0]["update"],
        json!({"kind":"revoked"})
    );

    open(&mut e, "after", NOW + 1000);
    let input = serde_json::from_value(json!({
        "a":"mute","as":account(),"target":{"k":"word","word":"preview"},
        "on":true,"visibility":"private"
    }))
    .expect("mute edit");
    let edit = Edit::read(&input).expect("preview").expect("edit");
    let request = Request {
        client: 2,
        req: "preview".into(),
    };
    e.preview_action_window(request.clone(), Some(edit));
    assert_eq!(
        poll(&mut e, NOW + 1001)[0]["update"],
        json!({"kind":"revoked"})
    );
    open(&mut e, "staged", NOW + 2000);
    e.preview_action_window(request, None);
    assert_eq!(
        poll(&mut e, NOW + 2001)[0]["update"],
        json!({"kind":"revoked"})
    );
}

#[test]
fn open_relays_outside_the_settings_are_asked_after_the_readers_own() {
    let private = "wss://localhost/";
    let mut e = engine(&[A, B, private]);
    // First by name, but not the reader's own: it comes second.
    e.network.configured_reads.remove(A);
    e.network.configured_reads.remove(private);
    let start = start(&mut e);
    let planned = &start[0]["update"]["planned"];
    assert_eq!(planned["selectedRelays"], 2);
    assert_eq!(planned["outsideRelays"], 1);
    assert_eq!(planned["skipped"]["unconfigured"], 1);
    let wires = requests(&mut e);
    assert!(wires[B].ends_with("-0") && wires[A].ends_with("-1"));
    let event = list(900, 2);
    row(&mut e, A, &wires[A], &event);
    eose(&mut e, A, &wires[A]);
    eose(&mut e, B, &wires[B]);
    e.tick(NOW + 2);
    let result = poll(&mut e, NOW + 10);
    assert_eq!(observation(&result, A)["outside"], true);
    assert_eq!(observation(&result, A)["snapshot"], event.id);
    assert_eq!(observation(&result, B)["outside"], false);
    // Losing the socket keeps what was read; turning out to be private does not.
    e.network.relays.remove(A);
    assert!(e.poll_follow_care(NOW + 11).is_empty());
    e.network.configured_reads.insert(A.into(), false);
    assert_eq!(poll(&mut e, NOW + 12)[0]["update"]["kind"], "revoked");
}
