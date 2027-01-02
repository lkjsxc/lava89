use super::*;

fn paged() -> Engine {
    let mut e = engine();
    for n in 1..=160 {
        put(&mut e, note(n, n, "yellow green"));
        put(&mut e, act(1000 + n, 300, 7, n));
    }
    e
}
#[test]
fn stable_equal_time_cursor_frozen_window_changes_and_expiry() {
    let mut e = paged();
    let rev = e.store.revision();
    let out = sample(&e);
    let c = &out["coverage"];
    assert_eq!(c["indexVisits"], 640);
    assert_eq!(c["admittedNotes"], 160);
    assert_eq!(c["scopedReactions"], 160);
    assert_eq!(out["result"]["notes"][0]["id"], id(129));
    assert_eq!(out["result"]["terms"][0]["key"], "green");
    assert_eq!(out["outcome"]["kind"], "completeBounded");
    assert_eq!(out, sample(&paged()));
    assert_eq!(rev, e.store.revision());
    assert!(e.network.drain_effects().is_empty());

    let account = id(900);
    let mut s = Service::default();
    for (i, window) in [Window::H1, Window::H6, Window::H24]
        .into_iter()
        .enumerate()
    {
        let mut q = start("q", Cohort::All);
        q.query.window = window;
        let msg = wire(&s.start(&e, Some(&account), 1, q, MS + 999)[0]);
        assert_eq!(
            msg["update"]["scope"]["sinceS"],
            NOW - [3600, 21600, 86400][i]
        );
        assert_eq!(msg["asOfS"], NOW);
        assert_eq!(msg["update"]["scope"]["window"], ["h1", "h6", "h24"][i]);
        assert!(s.pump(&e, Some(&account), || MS + 999).is_empty());
        if i == 0 {
            assert!(e.store.note_seen(&id(160), B));
        } else {
            put(&mut e, note(5000 + i as u64, 22, "blue"));
        }
        let out = finish(&mut s, &e, &account);
        assert_eq!(out["outcome"]["reasons"], json!(["concurrentChange"]));
        assert_eq!(s.cancel(1, "q").len(), 1);
        s = Service::default();
    }
    let mut e = engine();
    put(
        &mut e,
        event(
            1,
            1,
            1,
            "expires",
            vec![tag("expiration", &(NOW + 1).to_string())],
        ),
    );
    launch(&mut s, &e, &account, Cohort::All);
    finish(&mut s, &e, &account);
    assert_eq!(s.wake_at(MS), Some(MS + 1000));
    let out = s.validate(&e, Some(&account), MS + 1000);
    assert_eq!(wire(&out[0])["t"], "trending.invalidated");
    assert!(s.wake_at(MS).is_none());

    let mut e = paged();
    launch(&mut s, &e, &account, Cohort::All);
    assert!(s.pump(&e, Some(&account), || MS).is_empty());
    e.network.configured_reads.remove(A);
    let out = s.pump(&e, Some(&account), || MS);
    assert_eq!(out.len(), 1);
    assert_eq!(
        wire(&out[0])["update"]["outcome"]["reasons"],
        json!(["invalidated"])
    );
}

// The Worker arms the next turn at wake_at, so turns cost request time.
#[test]
fn an_ordinary_japanese_sample_publishes_before_the_deadline() {
    let text = "今日は朝から天気がとても良かったので近所の公園まで散歩に出かけて新しい喫茶店で珈琲を飲みました";
    let mut e = engine();
    for n in 1..=412 {
        put(&mut e, note(n, 1 + n % 100, text));
        for k in 1..=3 {
            put(&mut e, act(1000 * k + n, 200 + (n + k) % 90, 7, n));
        }
    }
    let account = id(900);
    let mut s = Service::default();
    launch(&mut s, &e, &account, Cohort::All);
    let mut now = MS;
    let out = loop {
        now = s.wake_at(now).expect("running");
        let out = s.pump(&e, Some(&account), || now);
        assert!(s.last.operations <= budget::OPS);
        if !out.is_empty() {
            break wire(&out[0]);
        }
    };
    assert_eq!(out["update"]["kind"], "snapshot", "{}", out["update"]);
    assert_eq!(out["update"]["outcome"]["kind"], "completeBounded");
    assert_eq!(out["update"]["coverage"]["admittedNotes"], 412);
    assert_eq!(out["update"]["coverage"]["admittedReactions"], 1236);
}

#[test]
fn port_ownership_busy_cancel_supersede_detach_and_account_epochs() {
    let mut e = paged();
    let mut s = Service::default();
    let a = id(900);
    let b = id(901);
    let q = || start("q", Cohort::All);
    let first = launch(&mut s, &e, &a, Cohort::All);
    assert!(s.pump(&e, Some(&a), || MS).is_empty());
    let busy = s.start(&e, Some(&b), 2, q(), MS);
    assert_eq!(busy[0].0, 2);
    assert_eq!(wire(&busy[0])["update"]["outcome"]["code"], "busy");
    assert!(s.cancel(2, "q").is_empty());
    let out = s.start(&e, Some(&a), 1, start("next", Cohort::All), MS);
    assert_eq!(out.len(), 2);
    assert_eq!(wire(&out[0])["update"]["outcome"]["kind"], "cancelled");
    assert_eq!(wire(&out[0])["generation"], first["generation"]);
    assert_ne!(wire(&out[1])["generation"], first["generation"]);
    assert!(s.cancel(1, "q").is_empty());
    assert_eq!(s.cancel(1, "next").len(), 1);
    assert!(s.cancel(1, "next").is_empty());

    s.start(&e, Some(&a), 1, start("detach", Cohort::All), MS);
    s.detach(1);
    put(&mut e, note(555, 1, "late"));
    assert!(s.pump(&e, Some(&a), || MS).is_empty());
    let launched = s.start(&e, Some(&a), 3, q(), MS);
    assert_eq!(launched[0].0, 3);
    let out = s.pump(&e, Some(&b), || MS);
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].0, 3);
    assert_eq!(
        wire(&out[0])["update"]["outcome"]["reasons"],
        json!(["invalidated"])
    );
    assert!(s.revoke().is_empty());
    let fresh = s.start(&e, Some(&a), 4, q(), MS);
    assert_ne!(wire(&fresh[0])["accountEpoch"], first["accountEpoch"]);
    let out = pump(&mut s, &e, &a);
    assert!(
        out.iter()
            .all(|m| m.0 == 4 && wire(m)["generation"] == wire(&fresh[0])["generation"])
    );
    let out = s.revoke();
    assert_eq!(out[0].0, 4);
    assert_eq!(wire(&out[0])["t"], "trending.invalidated");
    assert!(s.revoke().is_empty());
    assert_eq!(
        wire(&s.start(&e, None, 5, q(), MS)[0])["update"]["outcome"]["code"],
        "accountUnavailable"
    );
}
