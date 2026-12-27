//! Project the zap flow into finished rows; the interface never parses receipts.
use super::{Query, note};
use crate::engine::{Engine, rows, zaps::Sender};
use serde_json::{Value, json};

/// A row is a canonical provider-authorized receipt (zap_flow::ledger): its signer is
/// the LNURL nostrPubkey of the recipient's verified Lightning address. One marked
/// `unverified` is only what the receipt says.
pub(super) fn rows(e: &Engine, q: &Query) -> Vec<Value> {
    let Some(converted) = q.convert() else {
        return vec![];
    };
    let account = q.account.as_deref();
    let author = |pubkey: &str| note::author(&rows::author_for(&e.store, pubkey, account));
    crate::engine::zap_flow::ledger(&e.store, &converted, &e.private_lists, &e.zaps.receipts)
        .unwrap_or_default()
        .into_iter()
        .map(|shown| {
            let receipt = shown.receipt;
            let mut row = json!({
                "kind": "zap",
                "key": receipt.id,
                "at": receipt.created_at.saturating_mul(1000),
                "amountMsat": receipt.amount_msat.to_string(),
                "recipient": author(&receipt.recipient),
            });
            match &receipt.payer {
                Sender::Public { pubkey } => row["sender"] = author(pubkey),
                Sender::Private => row["anonymous"] = json!("private"),
                Sender::Anonymous => row["anonymous"] = json!("anonymous"),
            }
            if !shown.verified {
                row["unverified"] = json!(true);
            } else if let Some(act) = super::acts::zap_ref(&e.store, receipt, account) {
                row["act"] = act;
            }
            if let Some(text) = super::acts::comment(&e.store, receipt) {
                row["comment"] = json!(text);
            }
            row
        })
        .collect()
}
