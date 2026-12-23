use super::*;

#[test]
fn small_filters_share_capacity_and_reconfiguration_is_atomic() {
    let budgets = LibraryBudgets {
        subscription_bytes: 1024 * 1024,
        dedup_bytes: 1024,
        max_relays: 32,
        ..Default::default()
    };
    let mut lib = LibraryNetwork::with_budgets(budgets).expect("valid budgets");
    lib.configure(vec![RELAY.into()], NOW).expect("one relay");
    lib.subscribe("live".into(), vec![json!({}); 12], NOW)
        .expect("small filters");
    lib.query("query".into(), vec![json!({})], NOW)
        .expect("query");
    let before = lib.net.requests.keys().cloned().collect::<Vec<_>>();
    assert_eq!(before.len(), 13);
    assert_eq!(
        lib.subscribe("full".into(), vec![json!({}); 5], NOW),
        Err("subscription-limit")
    );
    let routes = (0..32)
        .map(|i| format!("wss://relay-{i}.test/"))
        .collect::<Vec<_>>();
    assert_eq!(
        lib.configure(routes.clone(), NOW),
        Err("subscription-limit")
    );
    assert_eq!(lib.relay_urls(), [RELAY]);
    assert!(lib.subs.contains_key("query"));
    assert_eq!(lib.net.requests.keys().cloned().collect::<Vec<_>>(), before);
    lib.unsubscribe("live", NOW);
    lib.configure(routes.clone(), NOW)
        .expect("released reservations");
    assert_eq!(lib.relay_urls(), routes);
    assert!(!lib.subs.contains_key("query"));
    assert_eq!(
        lib.subscribe("wide".into(), vec![json!({}); 16_384], NOW),
        Err("subscription-limit")
    );
    assert!(lib.net.requests.is_empty());
}

#[test]
fn dedup_releases_only_the_oldest_id() {
    let mut seen = Seen::default();
    let bytes = 1024;
    for n in 0..10_000u32 {
        let mut id = [0; 32];
        id[..4].copy_from_slice(&n.to_le_bytes());
        assert!(seen.insert(id, bytes));
        assert!(!seen.insert(id, bytes));
        if n > 0 {
            id[..4].copy_from_slice(&(n - 1).to_le_bytes());
            assert!(!seen.insert(id, bytes));
        }
        assert!(seen.ids.len() * size_of::<[u8; 32]>() <= bytes);
    }
    assert!(seen.insert([0; 32], bytes));
}

#[test]
fn configured_publication_reservation_is_released_after_timeout() {
    let budgets = LibraryBudgets {
        publication_bytes: 10000,
        ..Default::default()
    };
    let mut lib = LibraryNetwork::with_budgets(budgets).expect("valid budgets");
    lib.configure(vec![RELAY.into()], NOW).expect("relay");
    let key = generate_secret_key();
    let event = |at| {
        json!(
            finalize_event(
                &EventTemplate {
                    pubkey: None,
                    created_at: at,
                    kind: 1,
                    tags: vec![],
                    content: "small".into(),
                },
                &key
            )
            .expect("signed")
        )
    };
    lib.publish("a".into(), event(1), 30_000, NOW)
        .expect("first");
    assert_eq!(
        lib.publish("b".into(), event(2), 30_000, NOW),
        Err("publication-limit")
    );
    lib.tick(NOW + 30_001);
    lib.publish("c".into(), event(2), 30_000, NOW + 30_002)
        .expect("released");
}

#[test]
fn reject_oversized_configuration_before_admission() {
    for config in [
        json!({"maxRelays": 65}),
        json!({"maxRestoreEvents":0}),
        json!({"verificationBytes": 9_000_000}),
        json!({"dedupBytes": 0}),
        json!({"declineBytes": 31}),
        json!({"subscriptionBytes": 0}),
    ] {
        let budgets = serde_json::from_value(config).expect("numeric fields");
        assert!(LibraryNetwork::with_budgets(budgets).is_err());
    }
}
