use super::*;

#[test]
fn scope_edges_independent_provenance_and_both_signed_follow_members() {
    let mut e = engine();
    for (n, at) in [(1, NOW - 3600), (2, NOW), (3, NOW + 1), (4, NOW - 3601)] {
        let mut note = note(n, n, "sample");
        note.created_at = at;
        put(&mut e, note);
    }
    put(&mut e, act(10, 3, 7, 1));
    put(&mut e, act(11, 4, 6, 1));
    put(&mut e, act(12, 3, 7, 2));
    put(&mut e, act(13, 3, 7, 4));
    for n in [1, 10] {
        assert!(e.store.note_seen(&id(n), B));
    }
    for (i, relay) in [
        None,
        Some(OTHER),
        Some("wss://search.test/"),
        Some("wss://outbox.test/"),
    ]
    .into_iter()
    .enumerate()
    {
        e.store.insert(note(20 + i as u64, 1, "excluded"), relay);
        e.store.insert(act(30 + i as u64, 2, 7, 1), relay);
    }
    for i in 0..6 {
        assert!(e.store.note_seen(&id(20), &format!("wss://{i}.test/")));
    }
    assert!(!e.store.note_seen(&id(20), A));
    let mut old = act(40, 5, 7, 1);
    old.created_at = NOW - 3601;
    put(&mut e, old);
    let result = sample(&e);
    let c = &result["coverage"];
    assert_eq!(c["configuredRelays"], 2);
    assert_eq!(c["sourceRelays"], 2);
    assert_eq!(c["admittedNotes"], 2);
    assert_eq!(c["admittedReactions"], 2);
    assert_eq!(c["admittedReposts"], 1);
    assert_eq!(c["unresolvedTargets"], 1);
    assert_eq!(c["noSourceEvidence"], 8);
    assert_eq!(result["outcome"]["kind"], "completeBounded");
    let err = Service::default().start(&e, Some(&id(900)), 1, start("q", Cohort::Follows), MS);
    assert_eq!(
        wire(&err[0])["update"]["outcome"]["code"],
        "cohortUnavailable"
    );
    let empty = signed(91, 3, "", vec![]);
    let account = empty.pubkey.clone();
    put(&mut e, empty);
    absent(&mut e, &account);
    assert_eq!(
        run(&e, &account, Cohort::Follows)["coverage"]["cohortSize"],
        0
    );
    let follows = signed(92, 3, "", vec![tag("p", &id(1)), tag("p", &id(3))]);
    let account = follows.pubkey.clone();
    put(&mut e, follows);
    absent(&mut e, &account);
    let result = run(&e, &account, Cohort::Follows);
    assert_eq!(result["coverage"]["cohortSize"], 2);
    assert_eq!(result["coverage"]["admittedNotes"], 1);
    assert_eq!(result["coverage"]["targetPairs"], 1);
    assert_eq!(result["result"]["notes"][0]["id"], id(1));

    let original = signed(93, 1, "original", vec![]);
    let outer = signed(
        94,
        6,
        &serde_json::to_string(&original).expect("original"),
        vec![tag("e", &original.id), tag("p", &original.pubkey)],
    );
    let mut e = engine();
    e.enqueue(A.into(), outer);
    e.tick(MS);
    absent(&mut e, &id(900));
    let result = sample(&e);
    assert_eq!(result["result"]["notes"][0]["id"], original.id, "{result}");
    let mut outsider = signed(95, 1, "unsigned body", vec![]);
    outsider.content.push_str(" changed");
    let outer = signed(
        96,
        6,
        &serde_json::to_string(&outsider).expect("original"),
        vec![tag("e", &outsider.id)],
    );
    e.enqueue(A.into(), outer);
    e.tick(MS);
    absent(&mut e, &id(900));
    let out = sample(&e);
    assert_eq!(out["coverage"]["admittedNotes"], 1);
    assert_eq!(out["coverage"]["unresolvedTargets"], 1);
    e.network.configured_reads.clear();
    assert_eq!(sample(&e)["coverage"]["indexVisits"], 0);
}
