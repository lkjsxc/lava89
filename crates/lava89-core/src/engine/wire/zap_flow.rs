//! Project the zap flow into finished rows; the interface never parses receipts.
use super::{Query, note};
use crate::engine::{
    Engine, rows,
    zaps::{Sender, flow},
};
use serde_json::{Value, json};

/// `checked` is true once the engine's provider check (LNURL nostrPubkey of the
/// recipient's verified Lightning address) accepted this exact receipt.
pub(super) fn rows(e: &Engine, q: &Query) -> Vec<Value> {
    let Some(converted) = q.convert() else {
        return vec![];
    };
    let account = q.account.as_deref();
    let author = |pubkey: &str| note::author(&rows::author_for(&e.store, pubkey, account));
    crate::engine::zap_flow::select(&e.store, &converted, &e.private_lists, &e.zaps.flow)
        .unwrap_or_default()
        .into_iter()
        .map(|(raw, receipt)| {
            let mut row = json!({
                "kind": "zap",
                "key": raw.id,
                "at": receipt.created_at.saturating_mul(1000),
                "amountMsat": receipt.amount_msat.to_string(),
                "recipient": author(&receipt.recipient),
                "checked": e.zaps.receipts.get(&e.store, &raw.id).is_some(),
            });
            match &receipt.payer {
                Sender::Public { pubkey } => row["sender"] = author(pubkey),
                Sender::Private => row["anonymous"] = json!("private"),
                Sender::Anonymous => row["anonymous"] = json!("anonymous"),
            }
            if let Some(text) = flow::comment(&raw, &receipt) {
                row["comment"] = json!(text);
            }
            if let Some(id) = &receipt.event {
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
            } else if let Some(address) = &receipt.address {
                row["address"] = json!(address);
            }
            row
        })
        .collect()
}
