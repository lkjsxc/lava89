#![allow(clippy::expect_used)]
use super::*;
use crate::store::Store;

pub(super) const A: &str = "wss://a.test/";
pub(super) fn target(n: u8) -> String {
    format!("{n:064x}")
}
pub(super) fn bucket(targets: &[String]) -> NostrFilter {
    let mut f = NostrFilter {
        kinds: Some(vec![1, 6, 7, 1111, 9735]),
        ..Default::default()
    };
    f.tags.insert("e".into(), targets.to_vec());
    f
}
pub(super) fn answered(
    network: &mut Network,
    filter: NostrFilter,
    received: &[(String, u64)],
    eose_ms: u64,
) {
    let mut r = page(A.into(), filter, None, received, eose_ms);
    r.members = BTreeSet::from(["~prefetch:home".to_owned()]);
    r.created_at = eose_ms - 500;
    network.requests.insert("e1".into(), r);
}

#[test]
fn count_watermark_survives_reload_while_its_rows_are_held() {
    let targets = [target(1), target(2)];
    let mut network = Network::default();
    answered(&mut network, bucket(&targets), &[], 2_000_000);
    let json = network.answered_json(2_000_000);
    let mut restored = Network::default();
    restored.restore_answered(&json, 2_100_000);
    assert_eq!(
        restored.answered.count_watermark(A, &bucket(&targets)),
        None
    );
    restored.validate_answered(&Store::new(10));
    // The answer ends at its EOSE second; a held subset bucket inherits it.
    assert_eq!(
        restored.answered.count_watermark(A, &bucket(&targets)),
        Some(2_001)
    );
    assert_eq!(
        restored.answered.count_watermark(A, &bucket(&targets[..1])),
        Some(2_001)
    );
    // A target never answered, another relay or a page consumer gets nothing.
    assert_eq!(
        restored
            .answered
            .count_watermark(A, &bucket(&[target(1), target(3)])),
        None
    );
    assert_eq!(
        restored
            .answered
            .count_watermark("wss://b.test/", &bucket(&targets)),
        None
    );
    assert_eq!(restored.answered.pages().count(), 0);
}

#[test]
fn a_bucket_spanning_several_held_answers_takes_the_earliest_end() {
    let mut network = Network::default();
    answered(
        &mut network,
        bucket(&[target(1), target(2)]),
        &[],
        2_000_000,
    );
    network.capture_answered(2_000_000);
    network.requests.remove("e1");
    answered(&mut network, bucket(&[target(3)]), &[], 2_050_000);
    network.capture_answered(2_050_000);
    network.validate_answered(&Store::new(10));
    let joined = bucket(&[target(1), target(2), target(3)]);
    assert_eq!(network.answered.count_watermark(A, &joined), Some(2_001));
    let open = bucket(&[target(1), target(4)]);
    assert_eq!(network.answered.count_watermark(A, &open), None);
}

#[test]
fn count_watermark_needs_every_received_reaction_held() {
    let targets = [target(1)];
    let mut network = Network::default();
    answered(
        &mut network,
        bucket(&targets),
        &[(target(9), 1_900)],
        2_000_000,
    );
    let json = network.answered_json(2_000_000);
    let mut restored = Network::default();
    restored.restore_answered(&json, 2_100_000);
    restored.validate_answered(&Store::new(10));
    assert_eq!(
        restored.answered.count_watermark(A, &bucket(&targets)),
        None
    );
}

#[test]
fn count_watermarks_never_push_out_view_pages() {
    let mut network = Network::default();
    let mut home = NostrFilter {
        kinds: Some(vec![1, 6]),
        ..Default::default()
    };
    home.authors = Some(vec!["a".repeat(64)]);
    let mut r = page(A.into(), home, None, &[], 2_000_000);
    r.members = BTreeSet::from(["home".to_owned()]);
    r.filter.since = Some(1_000);
    network.requests.insert("p".into(), r);
    for n in 0..(MAX_COUNTS as u64 + 10) {
        network.requests.remove("e1");
        answered(
            &mut network,
            bucket(&[format!("{n:064x}")]),
            &[],
            2_000_000 + n,
        );
        network.capture_answered(2_000_000 + n);
    }
    let held = network
        .answered
        .records
        .iter()
        .filter(|r| stream(&r.page.page_filter))
        .count();
    assert_eq!(held, MAX_COUNTS);
    network.validate_answered(&Store::new(10));
    assert_eq!(network.answered.pages().count(), 1);
}

pub(super) fn sent(n: &mut Network) -> Vec<(String, serde_json::Value)> {
    n.drain_effects()
        .into_iter()
        .filter_map(|e| match e {
            crate::engine::network::Effect::Send(relay, raw) => {
                let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
                (v[0] == "REQ").then_some((relay, v))
            }
            _ => None,
        })
        .collect()
}

#[test]
fn reload_resumes_a_held_count_bucket_with_since() {
    use lava89_protocol::{EventTemplate, finalize_event, parse_secret_key_hex};
    const START: u64 = 1_800_000_000_000;
    let mut want = bucket(&[target(1), target(2)]);
    want.limit = Some(200);
    let key = parse_secret_key_hex(&"07".repeat(32)).expect("fixture key");
    let events: Vec<_> = (0..20)
        .map(|i| {
            let template = EventTemplate {
                pubkey: None,
                created_at: START / 1000 - 300 + i,
                kind: 7,
                content: "+".into(),
                tags: vec![vec!["e".into(), target(1)]],
            };
            finalize_event(&template, &key).expect("signed")
        })
        .collect();
    let wants = || vec![("feed".to_owned(), want.clone(), Default::default())];
    let mut store = Store::new(1000);
    let mut n = Network::default();
    n.configure(vec![A.into()], START);
    n.plan(wants(), &store, START);
    n.connected(A, START + 1);
    n.tick(START + 100);
    let reqs = sent(&mut n);
    assert_eq!(reqs.len(), 1);
    let wire = reqs[0].1[1].as_str().expect("wire").to_owned();
    for event in &events {
        let frame = serde_json::json!(["EVENT", wire, event]).to_string();
        assert!(n.message(A, &frame, START + 110).is_some());
        store.insert(event.clone(), Some(A));
        n.confirm_page_event(A, event);
        n.event(A, event, START + 111);
    }
    let eose = serde_json::json!(["EOSE", wire]).to_string();
    n.message(A, &eose, START + 120);
    n.plan(wants(), &store, START + 300);
    let blob = n.answered_json(START + 400);

    let mut reloaded = Network::default();
    reloaded.configure(vec![A.into()], START + 10_000);
    reloaded.restore_answered(&blob, START + 10_000);
    reloaded.plan(wants(), &store, START + 10_000);
    reloaded.connected(A, START + 10_001);
    reloaded.tick(START + 10_100);
    let reqs = sent(&mut reloaded);
    assert_eq!(reqs.len(), 1, "{blob}");
    assert_eq!(
        reqs[0].1[2]["since"],
        serde_json::json!(START / 1000 - 1),
        "{blob}"
    );
    // A reaction no longer held voids the watermark: the full bucket is asked again.
    let mut thinner = Store::new(1000);
    thinner.insert(events[0].clone(), Some(A));
    let mut cold = Network::default();
    cold.configure(vec![A.into()], START + 10_000);
    cold.restore_answered(&blob, START + 10_000);
    cold.plan(wants(), &thinner, START + 10_000);
    cold.connected(A, START + 10_001);
    cold.tick(START + 10_100);
    assert!(sent(&mut cold)[0].1[2].get("since").is_none());
}

#[test]
fn a_held_person_zap_page_never_breaks_a_note_zap_bucket() {
    let mut person = NostrFilter {
        kinds: Some(vec![9735]),
        ..Default::default()
    };
    person.tags.insert("p".into(), vec!["a".repeat(64)]);
    let mut network = Network::default();
    answered(&mut network, person, &[], 2_000_000);
    network.capture_answered(2_000_000);
    network.validate_answered(&Store::new(10));
    let mut notes = NostrFilter {
        kinds: Some(vec![9735]),
        ..Default::default()
    };
    notes.tags.insert("e".into(), vec![target(1)]);
    assert_eq!(network.answered.count_watermark(A, &notes), None);
}
