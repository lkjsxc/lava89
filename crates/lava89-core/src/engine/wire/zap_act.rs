//! A zap as an act: who zapped, how much and their words. The receipt itself is signed by a wallet server, so the
//! actor is the payer of the signed request, and only a provider-authorized receipt names one.
use crate::{
    engine::{
        Engine, rows,
        zaps::{Sender, Target, TrustedReceipt},
    },
    store::Store,
};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

/// The zapper's public words, bounded for display; a private zap keeps its own encrypted.
pub(in crate::engine::wire) fn comment(store: &Store, receipt: &TrustedReceipt) -> Option<String> {
    let text: String = receipt.comment(store)?.trim().chars().take(500).collect();
    (!text.is_empty()).then_some(text)
}

/// None for an anonymous or private zap: there is nobody to answer.
pub(in crate::engine::wire) fn zap_ref(
    store: &Store,
    receipt: &TrustedReceipt,
    account: Option<&str>,
) -> Option<Value> {
    let Sender::Public { pubkey } = &receipt.payer else {
        return None;
    };
    let mut value = super::state(store, &receipt.id, pubkey, account);
    value["type"] = json!("zap");
    value["eventKind"] = json!(9735);
    value["at"] = json!(receipt.created_at.saturating_mul(1000));
    value["amountMsat"] = json!(receipt.amount_msat.to_string());
    // A zapped event is shown as the zap's context; a zapped profile has only its name to say so.
    if let Target::Profile { pubkey } = &receipt.target {
        value["recipient"] = super::super::note::author(&rows::author_for(store, pubkey, account));
    }
    if let Some(text) = comment(store, receipt) {
        value["comment"] = json!(text);
    }
    Some(value)
}

/// Any act that can be answered: a reaction, a repost or a confirmed zap with a named payer.
pub(in crate::engine::wire) fn any_ref(
    engine: &Engine,
    event: &NostrEvent,
    account: Option<&str>,
) -> Option<Value> {
    if event.kind == 9735 {
        let receipt = engine.zaps.receipts.get(&engine.store, &event.id)?;
        return zap_ref(&engine.store, receipt, account);
    }
    super::act_ref(&engine.store, event, account)
}
