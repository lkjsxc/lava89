#![allow(clippy::expect_used)]
use super::*;
use crate::store::Store;

const RELAY: &str = "wss://a.test/";

fn thread() -> NostrFilter {
    let mut filter = NostrFilter {
        kinds: Some(vec![1, 42]),
        limit: Some(200),
        ..Default::default()
    };
    filter.tags.insert("e".into(), vec!["e".repeat(64)]);
    filter
}

/// A network restored from an earlier session's held pages, with the new
/// session's cache-resumed head answered empty from `since` 908.
fn resumed(held: &[(u64, u64)]) -> Network {
    let rows: Vec<_> = held
        .iter()
        .map(|(start, end)| {
            serde_json::json!({"relay": RELAY, "filter": {"#e": ["e".repeat(64)], "kinds": [1, 42], "limit": 200},
                "at": 1_000_000, "range": [start, end], "shard": null, "ids": []})
        })
        .collect();
    let mut network = Network::default();
    network.restore_answered(&serde_json::Value::Array(rows).to_string(), 1_000_000);
    network.validate_answered(&Store::new(10));
    let mut head = page(RELAY.into(), thread(), None, &[], 1_000_000);
    head.filter.since = Some(908);
    head.cached_until = Some(910);
    head.page_limit = 200;
    network.requests.insert("e1".into(), head);
    network
}

#[test]
fn a_held_complete_answer_below_the_head_ends_its_history() {
    let network = resumed(&[(0, 911)]);
    assert!(network.page_exhausted(&thread()));
    assert_eq!(network.page_cursor(&thread()), None);
}

#[test]
fn held_pages_move_the_cursor_below_what_they_already_answered() {
    // Two adjoining pages chain down to second 500; a full page cut its oldest
    // second, so the next read includes 499.
    let network = resumed(&[(700, 911), (500, 700)]);
    assert!(!network.page_exhausted(&thread()));
    assert_eq!(network.page_cursor(&thread()), Some(499));
}

#[test]
fn without_adjoining_held_pages_the_head_owes_its_cached_boundary() {
    for held in [&[][..], &[(0, 900)][..], &[(950, 2_000)][..]] {
        let network = resumed(held);
        assert!(!network.page_exhausted(&thread()));
        assert_eq!(network.page_cursor(&thread()), Some(910));
    }
}

#[test]
fn the_page_after_a_resumed_head_reads_below_what_the_head_owes() {
    // The head's wire read only from `since`: its one arrival is the newest note. Continuing
    // from that arrival re-read the newest page, whose oldest row met the page's own cursor,
    // and Home reported its history stalled (Post 159824).
    let mut network = resumed(&[(700, 911), (500, 700)]);
    let members = std::collections::BTreeSet::from(["s1".to_string()]);
    let head = network.requests.get_mut("e1").expect("resumed head");
    head.members = members.clone();
    head.oldest = head.received.record("a", 912, 200);
    let mut next = thread();
    next.until = network.page_cursor(&thread());
    assert_eq!(next.until, Some(499));
    let (wire, exhausted, pending) = network.page_request(RELAY, &next, &members, None);
    assert_eq!((wire.until, exhausted, pending), (Some(499), false, None));
}
