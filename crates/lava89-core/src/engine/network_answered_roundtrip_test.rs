#![allow(clippy::expect_used)]
use super::tests::{A, answered, bucket, sent, target};
use super::*;
use crate::store::Store;
use lava89_protocol::{EventTemplate, finalize_event, parse_secret_key_hex};

const FIRST: u64 = 1_800_000_000;
const LAST: u64 = FIRST + 300;
const RELOAD: u64 = (LAST + 60) * 1000;

fn reload(blob: &str, want: &NostrFilter, store: &Store) -> (Option<u64>, Option<u64>) {
    let mut network = Network::default();
    network.configure(vec![A.into()], RELOAD);
    network.restore_answered(blob, RELOAD);
    network.plan(
        vec![("feed".into(), want.clone(), Query::default())],
        store,
        RELOAD,
    );
    let watermark = network.answered.count_watermark(A, want);
    network.connected(A, RELOAD + 1);
    network.tick(RELOAD + 100);
    let requests = sent(&mut network);
    assert_eq!(requests.len(), 1);
    (watermark, requests[0].1[2]["since"].as_u64())
}

#[test]
fn adjoining_counts_require_every_id_after_reload() {
    let mut want = bucket(&[target(1)]);
    want.limit = Some(200);
    let key = parse_secret_key_hex(&"07".repeat(32)).expect("fixture key");
    let events: Vec<_> = (0..201)
        .map(|i| {
            let template = EventTemplate {
                pubkey: None,
                created_at: if i < 100 { FIRST - 200 + i } else { FIRST + i },
                kind: 7,
                content: "+".into(),
                tags: vec![vec!["e".into(), target(1)]],
            };
            finalize_event(&template, &key).expect("signed reaction")
        })
        .collect();
    let ids: Vec<_> = events
        .iter()
        .map(|e| (e.id.clone(), e.created_at))
        .collect();
    for total in 199..=201 {
        let events = &events[..total];
        let missing = events.iter().max_by_key(|e| &e.id).expect("last ID");
        let mut full = Store::new(1000);
        let mut partial = Store::new(1000);
        for event in events {
            full.insert(event.clone(), Some(A));
            if event.id != missing.id {
                partial.insert(event.clone(), Some(A));
            }
        }
        for merge in [false, true] {
            let mut network = Network::default();
            answered(&mut network, want.clone(), &ids[..100], FIRST * 1000);
            network.requests.get_mut("e1").expect("base").page_limit = 200;
            network.capture_answered(FIRST * 1000);
            // Only a held base can merge. Without validation the same intervals stay separate.
            if merge {
                network.validate_answered(&full);
            }
            let mut delta = want.clone();
            delta.since = Some(FIRST + 1);
            answered(&mut network, delta, &ids[100..total], LAST * 1000);
            network.requests.get_mut("e1").expect("delta").page_limit = 200;
            let blob = network.answered_json(LAST * 1000);
            assert!(blob.len() < MAX_BLOB);
            let records = &network.answered.records;
            assert_eq!(records.len(), if merge { 1 } else { 2 });
            if merge {
                assert_eq!(records[0].range, 0..LAST + 1);
                assert_eq!(records[0].page.received.len(), total);
            }
            assert_eq!(
                reload(&blob, &want, &full),
                (Some(LAST + 1), Some(LAST - 1))
            );
            let retained = (!merge && missing.created_at > FIRST).then_some(FIRST + 1);
            let observed = reload(&blob, &want, &partial);
            assert_eq!(
                observed,
                (retained, retained.map(|end| end - 2)),
                "{total} IDs, merge={merge}, missing second {}",
                missing.created_at
            );
            if merge && total == 201 {
                // A short list is unsafe both with a mismatching count and
                // after a pre-fix reload saved the prefix without a count.
                let mut rows: serde_json::Value = serde_json::from_str(&blob).expect("ledger");
                let ids = rows[0]["ids"].as_array_mut().expect("IDs");
                ids[200] = ids[0].clone();
                assert_eq!(reload(&rows.to_string(), &want, &partial), (None, None));
                rows[0]["ids"].as_array_mut().expect("IDs").pop();
                assert_eq!(reload(&rows.to_string(), &want, &partial), (None, None));
                rows[0].as_object_mut().expect("record").remove("idCount");
                assert_eq!(reload(&rows.to_string(), &want, &partial), (None, None));
            }
        }
    }
}
