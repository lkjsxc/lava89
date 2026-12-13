//! Project the zap flow into finished rows; the interface never parses receipts.
use super::{Query, note};
use crate::engine::{
    Engine, rows,
    zaps::{Sender, Target},
};
use serde_json::{Value, json};

/// Every row is a canonical provider-authorized receipt (zap_flow::ledger): its
/// signer is the LNURL nostrPubkey of the recipient's verified Lightning address.
pub(super) fn rows(e: &Engine, q: &Query) -> Vec<Value> {
    let Some(converted) = q.convert() else {
        return vec![];
    };
    let account = q.account.as_deref();
    let author = |pubkey: &str| note::author(&rows::author_for(&e.store, pubkey, account));
    crate::engine::zap_flow::ledger(&e.store, &converted, &e.private_lists, &e.zaps.receipts)
        .unwrap_or_default()
        .into_iter()
        .map(|receipt| {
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
            // Bounded for display; private zaps keep theirs encrypted (None).
            let text: Option<String> = receipt
                .comment(&e.store)
                .map(|c| c.trim().chars().take(500).collect());
            if let Some(text) = text.filter(|t| !t.is_empty()) {
                row["comment"] = json!(text);
            }
            if let Target::Event { id } = &receipt.target {
                row["noteId"] = json!(id);
                if let Some(event) = e.store.get(id)
                    && matches!(event.kind, 1 | 42 | 1111 | 30023)
                    && !lava89_protocol::has_content_warning(&event)
                    && crate::engine::visibility::reason(
                        &e.store,
                        &converted,
                        &event,
                        &e.private_lists,
                    )
                    .is_none()
                {
                    let line = event
                        .content
                        .lines()
                        .find(|l| !l.trim().is_empty())
                        .unwrap_or_default();
                    row["snippet"] = json!(line.chars().take(180).collect::<String>());
                }
            }
            row
        })
        .collect()
}
