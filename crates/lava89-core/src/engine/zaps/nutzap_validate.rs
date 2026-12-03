//! Public NIP-61 evidence. No wallet access, mint mutation, or private proof lookup.
use super::super::{ReceiptRow, Sender, Target, Verification, event};
use crate::engine::native_wallet as wallet;
use lava89_nips::event::unique;
use lava89_protocol::NostrEvent;
use serde::Deserialize;
use std::collections::BTreeSet;

pub(super) type KeyRequest = (String, String);
pub(super) type Reason = &'static str;
#[derive(Deserialize)]
struct Proof {
    id: String,
    amount: u64,
    secret: crate::engine::accounts::secret::SecretText,
    #[serde(rename = "C")]
    c: String,
    dleq: Option<wallet::Dleq>,
}
pub(super) struct Candidate {
    pub mint: String,
    pub amount: u64,
    pub proofs: Vec<wallet::CashProof>,
    pub identities: Vec<String>,
}
pub(super) fn tag<'a>(raw: &'a NostrEvent, name: &'a str) -> Option<&'a str> {
    unique(&raw.tags, name).ok().flatten()
}
pub(super) fn validate(
    raw: &NostrEvent,
    note: &NostrEvent,
    policy: &NostrEvent,
    now: u64,
    allow_loopback: bool,
) -> Result<Candidate, Reason> {
    if raw.kind != 9321 || tag(raw, "e") != Some(&note.id) || tag(raw, "p") != Some(&note.pubkey) {
        return Err("target");
    }
    if raw.created_at > now.saturating_add(60) || event(raw).is_err() {
        return Err("signature");
    }
    if policy.kind != 10019 || policy.pubkey != note.pubkey || event(policy).is_err() {
        return Err("policy");
    }
    let info = wallet::info(&policy.tags);
    let key = tag(policy, "pubkey").ok_or("policy")?;
    if info.phase != "ready"
        || info.pubkey.as_deref() != Some(key)
        || info.mints.len() > wallet::MAX_MINTS
    {
        return Err("policy");
    }
    if raw
        .tags
        .iter()
        .any(|t| t.first().is_some_and(|v| v == "unit"))
        && tag(raw, "unit") != Some("sat")
    {
        return Err("unit");
    }
    let mint = wallet::mint_url(tag(raw, "u").ok_or("mint")?).ok_or("mint")?;
    if !policy.tags.iter().any(|t| {
        t.first().is_some_and(|v| v == "mint")
            && t.get(1).and_then(|v| wallet::mint_url(v)).as_deref() == Some(&mint)
            && (t.len() == 2 || t[2..].iter().any(|v| v == "sat"))
    }) {
        return Err("mint");
    }
    // Automatic public GETs use the same host restrictions as Lightning discovery.
    let loopback = allow_loopback
        && url::Url::parse(&mint)
            .is_ok_and(|u| matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")));
    if super::super::url::https(&mint).is_err() && !loopback {
        return Err("mint-host");
    }
    let mut amount = 0u64;
    let mut proofs = Vec::new();
    let mut seen = BTreeSet::new();
    for tag in raw
        .tags
        .iter()
        .filter(|t| t.first().is_some_and(|v| v == "proof"))
    {
        let text = tag.get(1).filter(|v| v.len() <= 2048).ok_or("proof")?;
        if seen.len() >= wallet::MAX_INPUTS {
            return Err("proof-limit");
        }
        let value: serde_json::Value = serde_json::from_str(text).map_err(|_| "proof")?;
        if value.get("dleq").is_some_and(serde_json::Value::is_null) {
            return Err("dleq");
        }
        let proof: Proof = serde_json::from_value(value).map_err(|_| "proof")?;
        if !wallet::receive_id(&proof.id)
            || !proof.amount.is_power_of_two()
            || proof.amount > (1 << 40)
            || !wallet::point(&proof.c)
        {
            return Err("proof");
        }
        wallet::proof_lock(&proof.secret, key).ok_or("lock")?;
        let y = wallet::hash_to_curve(&proof.secret).ok_or("proof")?;
        if !seen.insert(y) {
            return Err("duplicate-proof");
        }
        amount = amount.checked_add(proof.amount).ok_or("amount")?;
        if let Some(dleq) = proof.dleq {
            proofs.push(wallet::CashProof {
                id: proof.id,
                amount: proof.amount,
                secret: proof.secret,
                c: proof.c,
                dleq,
                witness: None,
            });
        }
    }
    if amount == 0 || amount > (1 << 40) {
        return Err("amount");
    }
    Ok(Candidate {
        mint,
        amount,
        proofs,
        identities: seen.into_iter().collect(),
    })
}
pub(super) fn row(
    raw: &NostrEvent,
    note: &NostrEvent,
    policy: &NostrEvent,
    mint: &str,
    amount: u64,
    now: u64,
) -> ReceiptRow {
    ReceiptRow {
        id: raw.id.clone(),
        created_at: raw.created_at,
        target: Target::Event {
            id: note.id.clone(),
        },
        sender: Sender::Public {
            pubkey: raw.pubkey.clone(),
        },
        recipient: note.pubkey.clone(),
        provider: None,
        amount_msat: (amount * 1000).to_string(),
        verification: Verification::Ecash,
        recipient_profile: policy.id.clone(),
        provider_endpoint: mint.into(),
        provider_observed_at: policy.created_at,
        verified_at: now,
        payment_hash: None,
        request_id: None,
        comment: None,
        author: None,
    }
}
