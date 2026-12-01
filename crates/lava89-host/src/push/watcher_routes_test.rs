use super::*;

#[test]
fn caps_connections_and_uses_defaults_for_unassigned_accounts() {
    let event = NostrEvent {
        id: String::new(),
        pubkey: String::new(),
        created_at: 0,
        kind: 10002,
        tags: vec![],
        content: String::new(),
        sig: String::new(),
    };
    let accounts: BTreeMap<_, _> = (0..80)
        .map(|account| {
            let key = format!("{account:02}");
            let devices = vec![Device {
                id: account,
                account: key.clone(),
                endpoint: String::new(),
                public: String::new(),
                auth: String::new(),
                kinds: 1,
                started: 0,
            }];
            let urls = (0..MAX_RELAYS)
                .map(|relay| format!("wss://relay-{account}-{relay}.example/"))
                .collect();
            (
                key,
                Account {
                    devices,
                    routes: Some((event.clone(), urls)),
                    mute: None,
                    inbox: None,
                },
            )
        })
        .collect();
    let fallback = "wss://fallback.example/".to_string();
    let plan = routes(&accounts, std::slice::from_ref(&fallback));
    assert_eq!(plan.len(), MAX_CONNECTIONS);
    assert_eq!(plan[&fallback].discovery.len(), 80);
    assert_eq!(plan[&fallback].listening.len(), 80 - MAX_CONNECTIONS + 1);
    for key in accounts.keys() {
        assert!(
            (1..=MAX_RELAYS).contains(
                &plan
                    .values()
                    .filter(|slot| slot.listening.contains(key))
                    .count()
            )
        );
    }
    let mut first = accounts;
    first.retain(|key, _| key == "00");
    let plan = routes(&first, &[fallback]);
    assert_eq!(plan.len(), MAX_RELAYS);
    assert!(
        plan.values()
            .all(|slot| slot.discovery == ["00"] && slot.listening == ["00"])
    );
}
