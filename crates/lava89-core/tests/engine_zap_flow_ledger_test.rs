#![allow(clippy::unwrap_used, clippy::expect_used)]
//! The Zaps tab counts only canonical provider-authorized payments. Claims a
//! provider never vouched for (no provider known, or a signer that is not the
//! recipient's provider) never reach the rows, so never the total or ranking
//! built from them; a republish counts once, as its original, even when the
//! original fell out of the bounded candidate window.
#[path = "engine_zaps/common/mod.rs"]
mod common;
mod engine_review_support;
#[path = "engine_zap_flow_support/mod.rs"]
mod support;
use common::{event, key};
use lava89_core::engine::zaps::Target;
use support::{PROVIDER, Zap, engine, flow_state, receipt, receipt_with, request};

#[test]
fn only_authorized_payments_reach_rows_totals_and_ranking() {
    // Recipient 2 has a provider (key 4); recipient 5 has none at all.
    let mut e = engine(&[2]);
    let note = event(2, 1, vec![], "zap me", 50);
    e.store.insert(note.clone(), None);
    let paid = Zap {
        note: Some(&note.id),
        ..Zap::default()
    };
    let trusted = receipt(&paid);
    // The no-provider fixture: well formed, but nobody vouches for the signer.
    let unbacked = receipt_with(
        &Zap {
            recipient: 5,
            msat: 900_000_000,
            at: 120,
            ..Zap::default()
        },
        &request(&Zap {
            recipient: 5,
            msat: 900_000_000,
            at: 120,
            ..Zap::default()
        }),
        "lnbc9000000000p",
        9,
    );
    // Authorization mismatch: recipient 2's provider is key 4, this is key 9.
    let forged_zap = Zap {
        note: Some(&note.id),
        msat: 800_000_000,
        at: 130,
        ..Zap::default()
    };
    let forged = receipt_with(&forged_zap, &request(&forged_zap), "lnbc8000000000p", 9);
    for raw in [&trusted, &unbacked, &forged] {
        e.store.insert(raw.clone(), None);
    }
    // Push the original out of the 400-receipt candidate window, then republish
    // the same payment (same provider, invoice and request) inside it.
    for i in 0..400 {
        e.store
            .insert(event(6, 9735, vec![], &format!("noise {i}"), 150), None);
    }
    let mut tags = trusted.tags.clone();
    tags.reverse();
    let republished = event(PROVIDER, 9735, tags, "", 200);
    e.store.insert(republished.clone(), None);

    let (rows, evidence) = flow_state(&mut e, "global", None);
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(rows[0]["key"], trusted.id, "the canonical original stands");
    assert_eq!(rows[0]["at"], 100_000);
    assert_eq!(rows[0]["amountMsat"], "21000");
    assert_eq!(rows[0]["recipient"]["pubkey"], key(2).public_key());
    // The window holds the republish, 399 noise events, nothing else: the noise
    // is reported as unconfirmed, the republish is the listed payment.
    assert_eq!(evidence["unverified"], 399, "{evidence:?}");
    assert_eq!(evidence["phase"], "ready");

    // The existing note total agrees: one payment, the trusted amount only.
    let total = e.zaps.receipts.total(
        &e.store,
        &e.zaps.providers,
        &Target::Event {
            id: note.id.clone(),
        },
        210,
    );
    assert_eq!((total.receipts, total.amount_msat.as_str()), (1, "21000"));
    assert!(e.zaps.receipts.canonical(&e.store, &forged.id).is_none());
    assert!(e.zaps.receipts.canonical(&e.store, &unbacked.id).is_none());
    assert_eq!(
        e.zaps
            .receipts
            .canonical(&e.store, &republished.id)
            .map(|r| r.id.as_str()),
        Some(trusted.id.as_str())
    );
}

#[test]
fn claims_inside_the_window_stay_out_of_the_rows() {
    // Without the noise, the forged and unbacked claims sit in the window
    // beside the trusted receipt and still never become rows.
    let mut e = engine(&[2]);
    let trusted = receipt(&Zap::default());
    let forged_zap = Zap {
        msat: 800_000_000,
        at: 130,
        ..Zap::default()
    };
    let forged = receipt_with(&forged_zap, &request(&forged_zap), "lnbc8000000000p", 9);
    let unbacked_zap = Zap {
        recipient: 5,
        at: 140,
        ..Zap::default()
    };
    let unbacked = receipt(&unbacked_zap);
    for raw in [&trusted, &forged, &unbacked] {
        e.store.insert(raw.clone(), None);
    }
    let (rows, evidence) = flow_state(&mut e, "global", None);
    let keys: Vec<_> = rows.iter().map(|r| r["key"].clone()).collect();
    assert_eq!(keys, vec![serde_json::json!(trusted.id)], "{rows:?}");
    assert_eq!(evidence["unverified"], 2, "{evidence:?}");
}
