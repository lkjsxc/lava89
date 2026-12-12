use super::*;

#[test]
fn restored_copy_requires_an_exact_match_and_counts_on_each_relay() {
    const SECOND: &str = "wss://second.test/";
    let event = finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 7,
            kind: 1,
            tags: vec![vec!["t".into(), "replay".into()]],
            content: "resident".into(),
        },
        &generate_secret_key(),
    )
    .expect("signed");
    let mut bad_sig = event.clone();
    bad_sig.sig = "0".repeat(128);
    let mut bad_body = event.clone();
    bad_body.content.push('!');
    let mut bad_tags = event.clone();
    bad_tags.tags[0].push("extra".into());

    let mut lib = LibraryNetwork::default();
    lib.restore(&json!([bad_sig, bad_body, bad_tags]).to_string());
    assert!(lib.store.is_empty());
    lib.restore(&json!([event]).to_string());
    let revision = lib.revision();
    assert_eq!(lib.store.len(), 1);
    lib.configure(vec![RELAY.into(), SECOND.into()], NOW)
        .expect("configure");
    lib.effects();
    for relay in [RELAY, SECOND] {
        lib.connected(relay, NOW + 1);
    }
    // Relay-only search leaves the ID unseen, so dedup cannot mask a bad copy.
    lib.subscribe("s".into(), vec![json!({"search":"resident"})], NOW + 2)
        .expect("subscribe");
    assert!(lib.output().is_empty());
    let wires: BTreeMap<_, _> = lib
        .net
        .requests
        .values()
        .map(|r| (r.relay.clone(), r.wire_id.clone()))
        .collect();
    for bad in [bad_sig, bad_body, bad_tags] {
        let frame = json!(["EVENT", wires[RELAY], bad]);
        lib.message(RELAY, &frame.to_string(), NOW + 3);
        assert!(lib.output().is_empty());
    }
    assert!(lib.store.seen_on(&event.id).is_empty());
    assert!(lib.net.requests.values().all(|r| r.received.is_empty()));

    for relay in [RELAY, SECOND] {
        let frame = json!(["EVENT", wires[relay], event]);
        lib.message(relay, &frame.to_string(), NOW + 4);
    }
    assert_eq!(lib.revision(), revision);
    assert_eq!(lib.store.seen_on(&event.id), [RELAY, SECOND]);
    assert_eq!(lib.output(), [json!({"t":"event","sub":"s","event":event})]);
    for r in lib.net.requests.values() {
        assert!(r.received.contains(&event.id) && r.received.verified());
        assert_eq!(r.last_event, Some(event.created_at));
    }
    for relay in [RELAY, SECOND] {
        let eose = json!(["EOSE", wires[relay]]);
        lib.message(relay, &eose.to_string(), NOW + 5);
    }
    assert_eq!(lib.output(), [json!({"t":"eose","sub":"s"})]);
}
