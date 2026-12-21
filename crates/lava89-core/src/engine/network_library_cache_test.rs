//! Check warm-cache callbacks against the original eager paths.
#![allow(clippy::expect_used)]
use super::*;

fn row(i: u64) -> NostrEvent {
    NostrEvent {
        id: format!("{i:064x}"),
        pubkey: format!("{:064x}", i % 7),
        created_at: 1000 + i / 3,
        kind: if i.is_multiple_of(4) { 7 } else { 1 },
        tags: vec![
            vec!["t".into(), format!("group-{}", i % 5)],
            vec!["p".into(), format!("{:064x}", i % 11)],
        ],
        content: format!("event {i}"),
        sig: "0".repeat(128),
    }
}

#[test]
fn zero_limit_has_no_cached_events_and_leaves_ids_unseen() {
    let mut lib = LibraryNetwork::default();
    lib.store.insert(row(1), None);
    assert_eq!(lib.store.len(), 1);
    lib.subscribe("s".into(), vec![json!({"limit":0})], 1)
        .expect("valid subscription");
    assert_eq!(lib.output(), [json!({"t":"eose","sub":"s"})]);
    assert!(lib.subs["s"].seen.ids.is_empty());
    assert_eq!(lib.subs["s"].filters[0].limit, Some(0));
}

fn eager_replay(store: &Store, filters: &[NostrFilter]) -> (Vec<Value>, BTreeSet<String>) {
    let rows = store.newest(store.len());
    let mut output = Vec::new();
    let mut seen = BTreeSet::new();
    for filter in filters.iter().filter(|f| f.search.is_none()) {
        for event in rows
            .iter()
            .filter(|event| matches_filter(event, filter))
            .take(filter.limit.unwrap_or(200).min(200) as usize)
        {
            if seen.insert(event.id.clone()) {
                output.push(json!({"t":"event","sub":"s","event":**event}));
            }
        }
    }
    (output, seen)
}

fn eager_snapshot(store: &Store) -> String {
    let mut rows = Vec::new();
    let mut bytes = 2;
    for event in store.newest(512) {
        let raw = serde_json::to_string(&*event).expect("event JSON");
        bytes += raw.len() + 1;
        if bytes > 4 * 1024 * 1024 {
            break;
        }
        rows.push(raw);
    }
    format!("[{}]", rows.join(","))
}

// No relay requests: every replay must finish with exactly one EOSE.
fn check(lib: &mut LibraryNetwork, filters: Vec<Value>) -> Vec<Value> {
    let parsed: Vec<_> = filters
        .iter()
        .map(|f| parse_filter_value(f).expect("filter"))
        .collect();
    let (expected, seen) = eager_replay(&lib.store, &parsed);
    let revision = lib.revision();
    lib.subscribe("s".into(), filters, 1).expect("subscribe");
    let mut events = lib.output();
    assert_eq!(events.pop(), Some(json!({"t":"eose","sub":"s"})));
    assert_eq!(events, expected);
    assert_eq!(
        lib.subs["s"]
            .seen
            .ids
            .iter()
            .map(crate::store::compact::encode_id)
            .collect::<BTreeSet<_>>(),
        seen
    );
    assert_eq!(lib.revision(), revision);
    lib.unsubscribe("s", 2);
    events
}

#[test]
fn replay_uses_the_resident_store_even_beyond_the_restore_window() {
    let mut lib = LibraryNetwork::default();
    assert!(check(&mut lib, vec![json!({})]).is_empty());
    assert_eq!(lib.snapshot(), eager_snapshot(&lib.store));
    for i in 0..516 {
        let mut event = row(i);
        if i % 13 == 0 {
            event.content = "large".repeat(8192);
        }
        lib.store.insert(event, None);
    }
    // IDs 3 and 4 share a timestamp on opposite sides of the cutoff.
    let rare = check(&mut lib, vec![json!({"ids":[row(3).id, row(4).id]})]);
    assert_eq!(rare.len(), 2);
    assert_eq!(rare[0]["event"]["id"], row(4).id);
    assert!(check(&mut lib, vec![json!({"search":""})]).is_empty());
    assert_eq!(check(&mut lib, vec![json!({})]).len(), 200);
    assert_eq!(check(&mut lib, vec![json!({"limit":900})]).len(), 200);
    let filters = vec![
        json!({"search":"large"}),
        json!({"limit":0}),
        json!({"kinds":[7],"limit":2}),
        json!({"limit":5}),
        json!({"authors":[row(21).pubkey],"since":1007,"until":1007}),
        json!({"#t":["group-2","group-4"],"#p":[row(32).tags[1][1]]}),
        json!({"kinds":[]}),
        json!({"ids":[]}),
    ];
    let events = check(&mut lib, filters);
    // The match at 512 uses one of the second filter's five slots again.
    for (event, i) in events.iter().zip([512, 508, 515, 514, 513, 511, 21]) {
        assert_eq!(event["event"]["id"], row(i).id);
    }
    let snapshot = lib.snapshot();
    assert!(snapshot == eager_snapshot(&lib.store));
    let saved: Vec<NostrEvent> = serde_json::from_str(&snapshot).expect("snapshot");
    assert_eq!(saved.len(), 512);
    assert_eq!(saved[511].id, row(4).id);
}

#[test]
fn exact_tag_fields_include_empty_values_and_binary_ids() {
    let mut lib = LibraryNetwork::default();
    let mut event = row(1);
    let id = "ab".repeat(32);
    event.tags.extend([
        vec![],
        vec!["x".into()],
        vec!["x".into(), "".into(), "later".into()],
        vec!["x".into(), "more".into()],
        vec!["λ".into(), id.clone()],
    ]);
    lib.store.insert(event, None);
    let mut missing = row(2);
    missing.tags.push(vec!["x".into()]);
    lib.store.insert(missing, None);
    assert_eq!(check(&mut lib, vec![json!({"#x":[""]})]).len(), 1);
    assert_eq!(
        check(&mut lib, vec![json!({"#x":["more"],"#λ":[id]})]).len(),
        1
    );
    for filter in [
        json!({"#x":["later"]}),
        json!({"#λ":[id.to_uppercase()]}),
        json!({"#x":[]}),
        json!({"authors":[]}),
    ] {
        assert!(check(&mut lib, vec![filter]).is_empty());
    }
}

fn signed(at: u64, content: String) -> NostrEvent {
    use lava89_protocol::{EventTemplate, finalize_event, parse_secret_key_hex};
    let fixture = parse_secret_key_hex(&"07".repeat(32)).expect("synthetic fixture");
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: at,
            kind: 1,
            tags: vec![vec!["t".into(), "line\n\tλ".into()]],
            content,
        },
        &fixture,
    )
    .expect("signed")
}

#[test]
fn snapshot_preserves_the_first_separator_charge_and_verified_restore() {
    let mut lib = LibraryNetwork::default();
    lib.store
        .insert(signed(9, "escaped \n \" \\ ☃".into()), None);
    for i in 4..9 {
        lib.store.insert(signed(i, "q".repeat(750_000)), None);
    }
    let prefix = eager_snapshot(&lib.store);
    let overhead = serde_json::to_string(&signed(3, String::new()))
        .expect("JSON")
        .len();
    // One byte for the real comma and one for the legacy first-row charge.
    let remaining = 4 * 1024 * 1024 - prefix.len() - overhead - 2;
    for extra in [0, 1] {
        let mut cache = LibraryNetwork::default();
        cache.restore(&prefix);
        cache
            .store
            .insert(signed(3, "z".repeat(remaining + extra)), None);
        cache
            .store
            .insert(signed(2, "would fit after overflow".into()), None);
        let revision = cache.revision();
        let snapshot = cache.snapshot();
        assert!(snapshot == eager_snapshot(&cache.store));
        assert_eq!(cache.revision(), revision);
        if extra == 0 {
            assert_eq!(snapshot.len(), 4 * 1024 * 1024 - 1);
        } else {
            assert!(snapshot == prefix);
        }
        let mut restored = LibraryNetwork::default();
        restored.restore(&snapshot);
        assert_eq!(restored.store.len(), 7 - extra);
        assert!(restored.snapshot() == snapshot);
        assert_eq!(check(&mut restored, vec![json!({})]).len(), 7 - extra);
    }
}

#[test]
fn configured_snapshot_can_hold_more_small_rows_and_stop_before_a_large_one() {
    let mut lib = LibraryNetwork::with_budgets(LibraryBudgets {
        max_restore_events: 800,
        snapshot_bytes: 512 * 1024,
        ..Default::default()
    })
    .expect("budgets");
    for i in 0..700 {
        lib.store.insert(row(i), None);
    }
    let snapshot = lib.snapshot();
    assert!(snapshot.len() <= 512 * 1024);
    assert_eq!(
        serde_json::from_str::<Vec<NostrEvent>>(&snapshot)
            .expect("snapshot")
            .len(),
        700
    );
    let mut huge = row(701);
    huge.content = "x".repeat(512 * 1024);
    lib.store.insert(huge, None);
    assert_eq!(lib.snapshot(), "[]");
}
