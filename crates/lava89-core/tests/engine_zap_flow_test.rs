#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The `zaps` source: provider-authorized receipts become rows; malformed and
//! duplicate ones do not. Unauthorized claims: engine_zap_flow_ledger_test.rs.
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
#[path = "engine_zap_flow_support/mod.rs"]
mod support;
use common::{event, key, tag};
use lava89_nips::event::UnsignedEvent;
use support::{PROVIDER, Zap, engine, flow, receipt, receipt_with, request};

#[test]
fn global_flow_shows_authorized_receipts_newest_first() {
    let mut e = engine(&[2, 5]);
    let note = event(2, 1, vec![], "hello zaps\nsecond line", 50);
    e.store.insert(note.clone(), None);
    let older = receipt(&Zap {
        note: Some(&note.id),
        ..Zap::default()
    });
    let newer = receipt(&Zap {
        sender: 3,
        recipient: 5,
        msat: 5_000_000,
        comment: "",
        at: 150,
        ..Zap::default()
    });
    e.store.insert(older.clone(), None);
    e.store.insert(newer.clone(), None);
    let rows = flow(&mut e, "global", None);
    assert_eq!(rows.len(), 2, "{rows:?}");
    assert_eq!(rows[0]["key"], newer.id);
    assert_eq!(rows[0]["amountMsat"], "5000000");
    assert!(rows[0].get("comment").is_none());
    let first = &rows[1];
    assert_eq!(first["sender"]["pubkey"], key(1).public_key());
    assert_eq!(first["recipient"]["pubkey"], key(2).public_key());
    assert_eq!(first["amountMsat"], "21000");
    assert_eq!(first["comment"], "great");
    let link = &first["eventContext"][0];
    assert_eq!(link["relation"], "zap");
    assert_eq!(
        (&link["id"], &link["state"]),
        (&serde_json::json!(note.id), &serde_json::json!("ok"))
    );
    assert_eq!(first["at"], 100_000);
    assert!(first.get("checked").is_none() && first.get("address").is_none());
}

#[test]
fn malformed_receipts_are_dropped() {
    // Signed by the recipient's real provider, so only the receipt itself is wrong.
    let mut e = engine(&[2]);
    let z = Zap::default();
    let good = request(&z);
    // Request changed after it was signed.
    let mut swapped = receipt_with(&z, &good, "lnbc210000p", PROVIDER);
    let changed = good.replace(&key(2).public_key(), &key(3).public_key());
    assert_ne!(changed, good);
    swapped = event(
        PROVIDER,
        9735,
        swapped
            .tags
            .iter()
            .map(|t| {
                if t[0] == "description" {
                    tag(&["description", &changed])
                } else {
                    t.clone()
                }
            })
            .collect(),
        "",
        101,
    );
    // Invoice amount differs from the request's amount tag.
    let wrong_amount = receipt_with(
        &Zap {
            at: 102,
            ..Zap::default()
        },
        &request(&Zap {
            at: 102,
            ..Zap::default()
        }),
        "lnbc990000p",
        PROVIDER,
    );
    // Test network invoice.
    let testnet = receipt_with(
        &Zap {
            at: 103,
            ..Zap::default()
        },
        &request(&Zap {
            at: 103,
            ..Zap::default()
        }),
        "lntb210000p",
        PROVIDER,
    );
    // The description is a kind 1 note, not a zap request.
    let note = UnsignedEvent::new(key(1).public_key(), 99, 1, vec![], "hi")
        .sign(&key(1), &[1; 32])
        .unwrap()
        .to_json()
        .unwrap();
    let not_request = receipt_with(
        &Zap {
            at: 104,
            ..Zap::default()
        },
        &note,
        "lnbc210000p",
        PROVIDER,
    );
    for bad in [&swapped, &wrong_amount, &testnet, &not_request] {
        e.store.insert(bad.clone(), None);
    }
    assert!(flow(&mut e, "global", None).is_empty());
}

#[test]
fn a_republished_receipt_counts_once() {
    let mut e = engine(&[2]);
    let z = Zap::default();
    let description = request(&z);
    let first = receipt_with(&z, &description, "lnbc210000p", PROVIDER);
    // Same invoice, same signer, published again later with different tag order.
    let mut tags = first.tags.clone();
    tags.reverse();
    let again = event(PROVIDER, 9735, tags, "", 140);
    e.store.insert(first.clone(), None);
    e.store.insert(again, None);
    let rows = flow(&mut e, "global", None);
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(rows[0]["key"], first.id);
}

#[test]
fn anonymous_zaps_name_nobody() {
    let mut e = engine(&[2]);
    let anon = receipt(&Zap {
        anon: true,
        ..Zap::default()
    });
    e.store.insert(anon, None);
    let rows = flow(&mut e, "global", None);
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(rows[0]["anonymous"], "anonymous");
    assert!(rows[0].get("sender").is_none());
    assert_eq!(rows[0]["comment"], "great");
}
