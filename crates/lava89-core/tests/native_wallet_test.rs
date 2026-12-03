#![allow(clippy::unwrap_used)]
use lava89_core::engine::native_wallet::{Ledger, balance, hash_to_curve, info, mint_url};
use serde_json::json;
use std::collections::BTreeMap;

const MINT: &str = "http://127.0.0.1:12345";
const C: &str = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
fn wallet() -> Ledger {
    let mut ledger = Ledger::default();
    // Deterministic disposable scalar, never an account or user's key.
    let fixture = json!([["privkey", format!("{:064x}", 2)], ["mint", MINT]]);
    ledger.wallet(&fixture.to_string(), &"f".repeat(64));
    assert!(ledger.configured);
    ledger
}
fn proof(secret: &str, amount: u64) -> serde_json::Value {
    json!({"id":"0000000000000001","secret":secret,"amount":amount,"C":C})
}
fn token(proofs: Vec<serde_json::Value>, deleted: Vec<String>) -> String {
    json!({"mint":MINT,"proofs":proofs,"del":deleted}).to_string()
}
#[test]
fn rollover_duplicates_and_deletion_are_not_counted() {
    let mut ledger = wallet();
    let a = "a".repeat(64);
    let b = "b".repeat(64);
    let c = "c".repeat(64);
    ledger.token(
        a.clone(),
        &token(vec![proof("spent-old", 8), proof("remain", 4)], vec![]),
    );
    ledger.token(
        b,
        &token(vec![proof("remain", 4), proof("new", 2)], vec![a]),
    );
    ledger.token(c.clone(), &token(vec![proof("duplicate", 16)], vec![]));
    ledger.delete(&[vec!["k".into(), "7375".into()], vec!["e".into(), c]]);
    ledger.token("d".repeat(64), &token(vec![proof("remain", 4)], vec![]));
    let groups = ledger.groups();
    let proofs = groups.get(&(MINT.into(), "sat".into())).unwrap();
    assert_eq!(proofs.values().sum::<u64>(), 6);
    assert_eq!(proofs.len(), 2);
    let response = json!({"states":[
        {"Y":hash_to_curve("remain").unwrap(),"state":"SPENT"},
        {"Y":hash_to_curve("new").unwrap(),"state":"UNSPENT"}
    ]});
    let result = balance(MINT.into(), "sat".into(), proofs.clone(), Some(&response));
    assert_eq!(
        (
            result.available,
            result.spent,
            result.pending,
            result.unverified
        ),
        (2, 4, 0, 0)
    );
    let output = serde_json::to_string(&result).unwrap();
    assert!(!output.contains("remain") && !output.contains("secret") && !output.contains(C));
}
#[test]
fn missing_duplicate_and_pending_mint_states_fail_closed() {
    let proofs = BTreeMap::from([("a".into(), 1), ("b".into(), 2), ("c".into(), 4)]);
    let response = json!({"states":[
        {"Y":"a","state":"PENDING"},{"Y":"b","state":"UNSPENT"},{"Y":"b","state":"SPENT"}
    ]});
    let result = balance(MINT.into(), "sat".into(), proofs, Some(&response));
    assert_eq!(
        (result.available, result.pending, result.unverified),
        (0, 1, 6)
    );
    assert_eq!(result.verification, "failed");
}
#[test]
fn unexpected_mint_and_conflicting_amounts_are_not_queried() {
    let mut ledger = wallet();
    ledger.token("a".repeat(64), &token(vec![proof("collision", 2)], vec![]));
    ledger.token("b".repeat(64), &token(vec![proof("collision", 4)], vec![]));
    ledger.token(
        "c".repeat(64),
        &json!({"mint":"https://untrusted.example","proofs":[proof("unexpected",16)]}).to_string(),
    );
    let groups = ledger.groups();
    assert!(ledger.partial);
    assert_eq!(groups.values().map(|g| g.len()).sum::<usize>(), 0);
    assert!(groups.keys().all(|(url, _)| url == MINT));
}
#[test]
fn key_mismatch_and_history_redeem_projection() {
    let mut ledger = wallet();
    let key = "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
    let advertised = info(&[
        vec!["mint".into(), MINT.into()],
        vec!["relay".into(), "ws://127.0.0.1:12345".into()],
        vec!["pubkey".into(), key.into()],
    ]);
    assert_eq!(ledger.info(advertised).phase, "mismatch");
    let redeemed = "c".repeat(64);
    ledger.history(
        "d".repeat(64),
        1,
        &json!([["direction", "in"], ["amount", "2"]]).to_string(),
        &[vec![
            "e".into(),
            redeemed.clone(),
            "".into(),
            "redeemed".into(),
        ]],
    );
    assert_eq!(ledger.activity[0].redeemed, vec![redeemed]);
    assert_eq!(ledger.activity[0].at, 1000);
    assert!(mint_url("http://remote.example").is_none());
    assert!(mint_url("https://user:pass@example.com").is_none());
}
