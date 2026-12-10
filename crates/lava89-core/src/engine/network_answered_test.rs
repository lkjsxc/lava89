#![allow(clippy::expect_used)]
use super::*;
use crate::store::Store;

const ID: &str = "1111111111111111111111111111111111111111111111111111111111111111";

fn home() -> NostrFilter {
    NostrFilter {
        kinds: Some(vec![1, 6]),
        authors: Some(vec!["a".repeat(64)]),
        ..Default::default()
    }
}

fn answered(network: &mut Network, received: &[(String, u64)], since: u64, at_ms: u64) {
    let mut r = page("wss://a.test/".into(), home(), None, received, at_ms);
    r.filter.since = Some(since);
    r.members = BTreeSet::from(["home".to_owned()]);
    r.created_at = at_ms;
    network.requests.insert("e1".into(), r);
}

#[test]
fn answered_page_round_trips_and_covers_its_source_after_restart() {
    let mut network = Network::default();
    answered(&mut network, &[], 1_000, 2_000_000);
    let json = network.answered_json(2_000_000);
    assert_eq!(network.answered_revision(), 1);
    // Capturing the same answer again is not a new revision.
    network.capture_answered(2_000_001);
    assert_eq!(network.answered_revision(), 1);

    let mut restored = Network::default();
    restored.restore_answered(&json, 2_100_000);
    // Unvalidated restored pages are not evidence.
    assert_eq!(
        restored
            .answered
            .covered_end("wss://a.test/", &home(), None, 1_500),
        None
    );
    restored.validate_answered(&Store::new(10));
    assert_eq!(
        restored
            .answered
            .covered_end("wss://a.test/", &home(), None, 1_500),
        Some(2_001)
    );
    // Another relay or filter is a different source.
    assert_eq!(
        restored
            .answered
            .covered_end("wss://b.test/", &home(), None, 1_500),
        None
    );
    let mut other = home();
    other.kinds = Some(vec![1]);
    assert_eq!(
        restored
            .answered
            .covered_end("wss://a.test/", &other, None, 1_500),
        None
    );
    // Older than the restored page's own start is not covered.
    assert_eq!(
        restored
            .answered
            .covered_end("wss://a.test/", &home(), None, 900),
        None
    );
}

#[test]
fn restored_page_needs_its_rows_held_and_expires_after_a_week() {
    let mut network = Network::default();
    answered(&mut network, &[(ID.to_owned(), 1_500)], 1_000, 2_000_000);
    let json = network.answered_json(2_000_000);

    let mut restored = Network::default();
    restored.restore_answered(&json, 2_000_000);
    restored.validate_answered(&Store::new(10));
    assert_eq!(
        restored
            .answered
            .covered_end("wss://a.test/", &home(), None, 1_500),
        None
    );

    let mut stale = Network::default();
    stale.restore_answered(&json, 2_000_000 + MAX_AGE_MS + 1);
    assert_eq!(stale.answered.records.len(), 0);
    stale.restore_answered("not json", 2_000_000);
    assert_eq!(stale.answered.records.len(), 0);
}

#[test]
fn private_and_unanswered_pages_are_not_recorded() {
    let mut network = Network::default();
    answered(&mut network, &[], 1_000, 2_000_000);
    if let Some(r) = network.requests.get_mut("e1") {
        r.page_filter.kinds = Some(vec![4]);
    }
    network.capture_answered(2_000_000);
    answered(&mut network, &[], 1_000, 2_000_000);
    if let Some(r) = network.requests.get_mut("e1") {
        r.page_eose = false;
    }
    network.capture_answered(2_000_000);
    assert_eq!(network.answered_revision(), 0);
}

#[test]
fn an_answer_is_recorded_before_verification_and_counts_once_its_rows_are_held() {
    use lava89_protocol::{EventTemplate, finalize_event, parse_secret_key_hex};
    let key = parse_secret_key_hex(&"07".repeat(32)).expect("fixture key");
    let template = EventTemplate {
        pubkey: None,
        created_at: 1_500,
        kind: 1,
        content: "hi".into(),
        tags: vec![],
    };
    let event = finalize_event(&template, &key).expect("signed");
    let mut network = Network::default();
    answered(&mut network, &[], 1_000, 2_000_000);
    let r = network.requests.get_mut("e1").expect("request");
    let mut filter = home();
    filter.authors = Some(vec![event.pubkey.clone()]);
    filter.since = Some(1_000);
    r.filter = filter.clone();
    r.page_filter = filter.clone();
    r.page_limit = 200;
    r.wire_id = "w1".into();
    // Received on w1 and still queued for verification when the request is
    // re-sent on w2 and then dropped by a replan.
    r.received.record(&event.id, event.created_at, usize::MAX);
    r.wire_id = "w2".into();
    network.capture_answered(2_000_000);
    assert_eq!(network.answered_revision(), 1);
    network.confirm_page_event("wss://a.test/", &event);
    assert!(network.requests["e1"].received.verified());
    network.requests.remove("e1");
    let mut store = Store::new(10);
    network.validate_answered(&store);
    assert_eq!(
        network
            .answered
            .covered_end("wss://a.test/", &filter, None, 1_500),
        None
    );
    store.insert(event, Some("wss://a.test/"));
    network.validate_answered(&store);
    assert_eq!(
        network
            .answered
            .covered_end("wss://a.test/", &filter, None, 1_500),
        Some(2_001)
    );
}

#[test]
fn deletion_watch_answers_never_displace_view_pages() {
    let mut network = Network::default();
    answered(&mut network, &[], 1_000, 2_000_000);
    // More deletion answers than the ledger holds, each a distinct merged bucket.
    for i in 0..2 * MAX_RECORDS {
        let mut filter = NostrFilter {
            kinds: Some(vec![5]),
            authors: Some(vec!["a".repeat(64)]),
            ..Default::default()
        };
        filter.tags.insert("e".into(), vec![format!("{i:064x}")]);
        let mut r = page("wss://a.test/".into(), filter, None, &[], 2_000_000);
        r.filter.since = Some(1_000);
        r.members = BTreeSet::from([format!("del{i}")]);
        network.requests.insert(format!("d{i}"), r);
    }
    network.capture_answered(2_000_100);
    network.validate_answered(&Store::new(10));
    assert_eq!(network.answered.records.len(), 1);
    assert_eq!(
        network
            .answered
            .covered_end("wss://a.test/", &home(), None, 1_500),
        Some(2_001)
    );
}
