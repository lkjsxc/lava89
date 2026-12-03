//! Bounded, fail-closed NIP-61 input policy, separate from mint effects.
use super::{CashProof, Info, MAX_AMOUNT, SecretText, hash_to_curve, mint_url, point};
use lava89_protocol::NostrEvent;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_INCOMING: usize = 128;
pub const MAX_INPUTS: usize = 16;
pub struct Nutzap {
    pub id: String,
    pub sender: String,
    pub at: u64,
    pub mint: String,
    pub amount: u64,
    pub proofs: Vec<CashProof>,
}
pub fn nutzap(event: &NostrEvent, account: &str, info: &Info) -> Option<Nutzap> {
    if event.kind != 9321 || info.phase != "ready" {
        return None;
    }
    let get = |name: &str| {
        let mut tags = event
            .tags
            .iter()
            .filter(|t| t.first().is_some_and(|n| n == name));
        let value = tags.next()?.get(1)?;
        tags.next().is_none().then_some(value.as_str())
    };
    if get("p")? != account {
        return None;
    }
    let units = event
        .tags
        .iter()
        .filter(|t| t.first().is_some_and(|n| n == "unit"))
        .count();
    if units != 0 && get("unit")? != "sat" {
        return None;
    }
    let mint = mint_url(get("u")?)?;
    if !info
        .mints
        .iter()
        .any(|m| mint_url(&m.url).as_deref() == Some(&mint) && m.units.iter().any(|u| u == "sat"))
    {
        return None;
    }
    let mut proofs = Vec::new();
    let mut seen = BTreeSet::new();
    let mut amount = 0u64;
    for tag in event
        .tags
        .iter()
        .filter(|t| t.first().is_some_and(|n| n == "proof"))
    {
        if proofs.len() == MAX_INPUTS {
            return None;
        }
        let raw = tag.get(1)?;
        if raw.len() > 2048 {
            return None;
        }
        let mut proof: CashProof = serde_json::from_str(raw).ok()?;
        if !valid_id(&proof.id)
            || !proof.amount.is_power_of_two()
            || proof.amount > MAX_AMOUNT
            || !point(&proof.c)
            || !seen.insert(hash_to_curve(&proof.secret)?)
        {
            return None;
        }
        proof.lock(info.pubkey.as_deref()?)?;
        proof.witness = None;
        amount = amount.checked_add(proof.amount)?;
        proofs.push(proof);
    }
    (!proofs.is_empty() && amount <= MAX_AMOUNT).then_some(Nutzap {
        id: event.id.clone(),
        sender: event.pubkey.clone(),
        at: event.created_at.saturating_mul(1000),
        mint,
        amount,
        proofs,
    })
}
pub fn valid_id(id: &str) -> bool {
    ((id.len() == 16 && id.starts_with("00")) || (id.len() == 66 && id.starts_with("01")))
        && id
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
pub fn receiving_key(content: &str, info: &Info) -> Option<lava89_nips::keys::SecretKey> {
    let tags: Vec<Vec<SecretText>> = serde_json::from_str(content).ok()?;
    let mut keys = tags
        .iter()
        .filter(|tag| tag.first().is_some_and(|t| &**t == "privkey"));
    let key = lava89_nips::keys::SecretKey::from_bytes(
        lava89_nips::unhex::<32>(keys.next()?.get(1)?).ok()?,
    )
    .ok()?;
    (keys.next().is_none() && info.pubkey.as_deref() == Some(&key.public_key())).then_some(key)
}
#[derive(Clone)]
pub struct Keyset {
    pub id: String,
    pub fee: u64,
    pub active: bool,
    pub keys: BTreeMap<u64, String>,
}
fn optional_u64(value: &Value) -> Option<u64> {
    if value.is_null() {
        Some(0)
    } else {
        value.as_u64()
    }
}
pub fn keyset(meta: &Value, material: &Value, now: u64) -> Option<Keyset> {
    let id = meta["id"].as_str()?;
    if !valid_id(id) || material["id"] != id || meta["unit"] != "sat" || material["unit"] != "sat" {
        return None;
    }
    let fee = optional_u64(&meta["input_fee_ppk"])?;
    let expiry = optional_u64(&meta["final_expiry"])?;
    if expiry != 0 && expiry <= now {
        return None;
    }
    let mut keys = BTreeMap::new();
    for (amount, key) in material["keys"].as_object()? {
        let amount = amount.parse::<u64>().ok()?;
        let key = key.as_str()?;
        if !amount.is_power_of_two() || !point(key) || keys.insert(amount, key.to_owned()).is_some()
        {
            return None;
        }
    }
    if keys.is_empty() || keys.len() > 64 {
        return None;
    }
    let mut h = Sha256::new();
    if id.starts_with("00") {
        for key in keys.values() {
            h.update(lava89_nips::unhex::<33>(key).ok()?);
        }
        if format!("00{}", &lava89_nips::hex(&h.finalize())[..14]) != id {
            return None;
        }
    } else {
        let fields = keys
            .iter()
            .map(|(a, k)| format!("{a}:{}", k.to_ascii_lowercase()))
            .collect::<Vec<_>>();
        h.update(fields.join(","));
        h.update(b"|unit:sat");
        if fee != 0 {
            h.update(format!("|input_fee_ppk:{fee}"));
        }
        if expiry != 0 {
            h.update(format!("|final_expiry:{expiry}"));
        }
        if format!("01{}", lava89_nips::hex(&h.finalize())) != id {
            return None;
        }
    }
    Some(Keyset {
        id: id.into(),
        fee,
        active: meta["active"].as_bool()?,
        keys,
    })
}
pub fn denominations(amount: u64, keys: &BTreeMap<u64, String>) -> Option<Vec<u64>> {
    let values = (0..64)
        .map(|n| 1u64 << n)
        .filter(|n| amount & n != 0)
        .collect::<Vec<_>>();
    (!values.is_empty() && values.len() <= 40 && values.iter().all(|n| keys.contains_key(n)))
        .then_some(values)
}
