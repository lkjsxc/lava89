#![allow(clippy::expect_used)]
//! Profile totals as count streams, merged answers and busy-queue capture.
use super::tests::{A, answered, bucket, sent, target};
use super::*;
use crate::store::Store;

fn followers(person: &str) -> NostrFilter {
    let mut f = NostrFilter {
        kinds: Some(vec![3]),
        limit: Some(200),
        ..Default::default()
    };
    f.tags.insert("p".into(), vec![person.into()]);
    f
}

fn notes(author: &str) -> NostrFilter {
    NostrFilter {
        kinds: Some(vec![1]),
        authors: Some(vec![author.into()]),
        limit: Some(200),
        ..Default::default()
    }
}

#[test]
fn profile_totals_are_count_streams_but_own_lists_and_feeds_are_not() {
    let p = "a".repeat(64);
    assert!(stream(&followers(&p)));
    assert!(stream(&notes(&p)));
    let own_list = NostrFilter {
        kinds: Some(vec![3]),
        authors: Some(vec![p.clone()]),
        ..Default::default()
    };
    let mut feed = notes(&p);
    feed.kinds = Some(vec![1, 6, 16, 30023]);
    let mut two = notes(&p);
    two.authors = Some(vec![p.clone(), "b".repeat(64)]);
    for f in [own_list, feed, two] {
        assert!(!stream(&f), "{f:?}");
    }
}

#[test]
fn a_revisited_profile_asks_its_totals_since_the_held_answer() {
    let (p, q) = ("a".repeat(64), "b".repeat(64));
    for want in [followers(&p), notes(&p)] {
        let mut network = Network::default();
        answered(&mut network, want.clone(), &[], 2_000_000);
        network.capture_answered(2_000_000);
        network.validate_answered(&Store::new(10));
        assert_eq!(network.answered.count_watermark(A, &want), Some(2_001));
        // Another person's totals never inherit it.
        let other = if want.authors.is_some() {
            notes(&q)
        } else {
            followers(&q)
        };
        assert_eq!(network.answered.count_watermark(A, &other), None);
    }
}

#[test]
fn a_watermarked_answer_extends_the_held_record_and_keeps_the_total_exact() {
    use lava89_protocol::{EventTemplate, finalize_event, parse_secret_key_hex};
    const START: u64 = 1_800_000_000_000;
    let p = "a".repeat(64);
    // Two followers: one follower's newer list would replace the held one.
    let follow = |at: u64, who: &str| {
        let key = parse_secret_key_hex(&who.repeat(32)).expect("fixture key");
        let template = EventTemplate {
            pubkey: None,
            created_at: at,
            kind: 3,
            content: String::new(),
            tags: vec![vec!["p".into(), p.clone()]],
        };
        finalize_event(&template, &key).expect("signed")
    };
    let wants = || vec![("profile".to_owned(), followers(&p), Default::default())];
    let mut store = Store::new(1000);
    let answer =
        |n: &mut Network, store: &mut Store, events: &[lava89_protocol::NostrEvent], at: u64| {
            n.connected(A, at + 1);
            n.tick(at + 100);
            let reqs = sent(n);
            assert_eq!(reqs.len(), 1);
            let wire = reqs[0].1[1].as_str().expect("wire").to_owned();
            for event in events {
                let frame = serde_json::json!(["EVENT", wire, event]).to_string();
                assert!(n.message(A, &frame, at + 110).is_some());
                store.insert(event.clone(), Some(A));
                n.confirm_page_event(A, event);
                n.event(A, event, at + 111);
            }
            n.message(A, &serde_json::json!(["EOSE", wire]).to_string(), at + 120);
            reqs[0].1[2].clone()
        };
    let mut n = Network::default();
    n.configure(vec![A.into()], START);
    n.plan(wants(), &store, START);
    let first = answer(
        &mut n,
        &mut store,
        &[follow(START / 1000 - 300, "07")],
        START,
    );
    assert!(first.get("since").is_none());
    n.plan(wants(), &store, START + 300);
    let blob = n.answered_json(START + 400);

    let later = START + 60_000;
    let mut revisit = Network::default();
    revisit.configure(vec![A.into()], later);
    revisit.restore_answered(&blob, later);
    revisit.plan(wants(), &store, later);
    let second = answer(
        &mut revisit,
        &mut store,
        &[follow(later / 1000 - 5, "08")],
        later,
    );
    assert_eq!(second["since"], serde_json::json!(START / 1000 - 1));
    revisit.plan(wants(), &store, later + 300);
    // The delta plus the held answer prove the whole follower total.
    assert!(revisit.count_complete(&followers(&p), &store));
    // One record per stream: the delta merged into the held answer.
    let records: Vec<_> = revisit
        .answered
        .records
        .iter()
        .filter(|r| stream(&r.page.page_filter))
        .collect();
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].range.start, 0);
    assert_eq!(records[0].page.received.len(), 2);
    assert_eq!(
        revisit.answered.count_watermark(A, &followers(&p)),
        Some(later / 1000 + 1)
    );
}

#[test]
fn a_count_answered_while_the_verify_queue_is_busy_is_recorded_at_its_eose() {
    // EOSE leaves `page_answered_at` unset until the whole verify queue drains;
    // a replan that drops the request first must not lose the answer.
    let targets = [target(1)];
    let mut network = Network::default();
    answered(&mut network, bucket(&targets), &[], 2_000_000);
    let r = network.requests.get_mut("e1").expect("request");
    r.page_answered_at = None;
    r.last_rx = 2_000_400;
    network.capture_answered(2_000_500);
    network.requests.remove("e1");
    network.validate_answered(&Store::new(10));
    assert_eq!(
        network.answered.count_watermark(A, &bucket(&targets)),
        Some(2_001)
    );
}
