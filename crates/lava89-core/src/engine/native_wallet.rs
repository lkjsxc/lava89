//! Read-only NIP-60/61 projection. Ciphertext is decrypted by the Worker; no proof
//! secret or wallet private key is present in the serializable projection.
use crate::engine::accounts::secret::SecretText;
use k256::{PublicKey, SecretKey, elliptic_curve::sec1::ToEncodedPoint};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
#[path = "native_wallet_history.rs"]
mod history;
#[path = "native_wallet_view.rs"]
mod view;
pub use view::*;
#[derive(Deserialize)]
struct Proof {
    id: String,
    amount: u64,
    secret: SecretText,
    #[serde(rename = "C")]
    c: String,
}
#[derive(Deserialize)]
struct Token {
    mint: String,
    #[serde(default = "sat")]
    unit: String,
    proofs: Vec<Proof>,
    #[serde(default)]
    del: Vec<String>,
}
pub(super) fn sat() -> String {
    "sat".into()
}
pub fn mint_url(raw: &str) -> Option<String> {
    if raw.len() > 2048 {
        return None;
    }
    let url = url::Url::parse(raw).ok()?;
    // HTTP is allowed only for explicit loopback fixtures.
    if !(url.scheme() == "https"
        || (url.scheme() == "http"
            && matches!(url.host_str(), Some("127.0.0.1" | "[::1]" | "localhost"))))
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    Some(url.as_str().trim_end_matches('/').into())
}
pub(super) fn unit(raw: &str) -> bool {
    !raw.is_empty()
        && raw.len() <= 16
        && raw
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}
pub(super) fn point(raw: &str) -> bool {
    raw.len() == 66
        && lava89_nips::unhex::<33>(raw)
            .ok()
            .is_some_and(|p| PublicKey::from_sec1_bytes(&p).is_ok())
}
pub fn hash_to_curve(secret: &str) -> Option<String> {
    let h = Sha256::new()
        .chain_update(b"Secp256k1_HashToCurve_Cashu_")
        .chain_update(secret)
        .finalize();
    for i in 0u32..256 {
        let digest = Sha256::new()
            .chain_update(h)
            .chain_update(i.to_le_bytes())
            .finalize();
        let mut bytes = [2u8; 33];
        bytes[1..].copy_from_slice(&digest);
        if PublicKey::from_sec1_bytes(&bytes).is_ok() {
            return Some(lava89_nips::hex(&bytes));
        }
    }
    None
}
#[derive(Default)]
pub struct Ledger {
    pub configured: bool,
    pub invalid: bool,
    pub partial: bool,
    key: Option<String>,
    allowed: BTreeSet<String>,
    tokens: BTreeMap<String, Token>,
    deleted: BTreeSet<String>,
    pub activity: Vec<Activity>,
}
impl Ledger {
    pub fn wallet(&mut self, content: &str, account: &str) {
        let Ok(tags) = serde_json::from_str::<Vec<Vec<SecretText>>>(content) else {
            self.invalid = true;
            return;
        };
        for tag in tags {
            let Some(v) = tag.get(1) else { continue };
            match tag.first().map(|s| &**s) {
                Some("mint") => {
                    if let Some(url) = mint_url(v) {
                        self.allowed.insert(url);
                    } else {
                        self.invalid = true;
                    }
                }
                Some("privkey") => {
                    let key = lava89_nips::unhex::<32>(v)
                        .ok()
                        .and_then(|s| SecretKey::from_slice(&zeroize::Zeroizing::new(s)[..]).ok());
                    let public = key.map(|k| {
                        lava89_nips::hex(&k.public_key().to_encoded_point(true).as_bytes()[1..])
                    });
                    if public.as_deref() == Some(account) || self.key.is_some() || public.is_none()
                    {
                        self.invalid = true;
                    }
                    self.key = public;
                }
                _ => {}
            }
        }
        self.configured = self.key.is_some()
            && !self.allowed.is_empty()
            && self.allowed.len() <= MAX_MINTS
            && !self.invalid;
        self.invalid |= !self.configured;
    }
    pub fn token(&mut self, id: String, content: &str) {
        if self.tokens.len() >= MAX_EVENTS {
            self.partial = true;
            return;
        }
        let Ok(mut token) = serde_json::from_str::<Token>(content) else {
            self.partial = true;
            return;
        };
        let Some(url) = mint_url(&token.mint) else {
            self.partial = true;
            return;
        };
        token.mint = url;
        if !unit(&token.unit) || token.proofs.len() > MAX_PROOFS || token.del.len() > MAX_EVENTS {
            self.partial = true;
            return;
        }
        self.tokens.insert(id, token);
    }
    pub fn delete(&mut self, tags: &[Vec<String>]) {
        if !tags
            .iter()
            .any(|t| t.first().is_some_and(|v| v == "k") && t.get(1).is_some_and(|v| v == "7375"))
        {
            return;
        }
        self.deleted.extend(
            tags.iter()
                .filter(|t| {
                    t.first().is_some_and(|v| v == "e")
                        && t.get(1).is_some_and(|v| lava89_protocol::is_event_id(v))
                })
                .map(|t| t[1].clone()),
        );
    }
    pub fn info(&self, mut info: Info) -> Info {
        if info.phase == "ready"
            && (info.pubkey != self.key
                || info
                    .mints
                    .iter()
                    .any(|m| mint_url(&m.url).is_none_or(|url| !self.allowed.contains(&url))))
        {
            info.phase = "mismatch";
        }
        info
    }
    pub fn groups(&mut self) -> Groups {
        let mut out = Groups::default();
        if !self.configured {
            return out;
        }
        for token in self.tokens.values() {
            self.deleted.extend(
                token
                    .del
                    .iter()
                    .filter(|id| lava89_protocol::is_event_id(id))
                    .cloned(),
            );
        }
        for url in &self.allowed {
            out.entry((url.clone(), sat())).or_default();
        }
        let mut total = 0;
        let mut seen: BTreeMap<(String, String), (String, u64)> = BTreeMap::new();
        let mut conflicts = BTreeSet::new();
        for (id, token) in std::mem::take(&mut self.tokens) {
            if self.deleted.contains(&id) {
                continue;
            }
            if !self.allowed.contains(&token.mint) {
                self.partial = true;
                continue;
            }
            let mint = token.mint;
            let unit = token.unit;
            let group = out.entry((mint.clone(), unit.clone())).or_default();
            for proof in token.proofs {
                total += 1;
                if total > MAX_PROOFS {
                    self.partial = true;
                    break;
                }
                if proof.amount == 0
                    || proof.amount > MAX_AMOUNT
                    || !proof.amount.is_power_of_two()
                    || proof.secret.len() > 4096
                    || proof.id.is_empty()
                    || proof.id.len() > 128
                    || !proof.id.bytes().all(|b| b.is_ascii_hexdigit())
                    || !point(&proof.c)
                {
                    self.partial = true;
                    continue;
                }
                if let Some(y) = hash_to_curve(&proof.secret) {
                    let key = (mint.clone(), y.clone());
                    if seen
                        .get(&key)
                        .is_some_and(|old| old != &(unit.clone(), proof.amount))
                    {
                        self.partial = true;
                        conflicts.insert(key.clone());
                    }
                    seen.entry(key).or_insert((unit.clone(), proof.amount));
                    group.entry(y).or_insert(proof.amount);
                } else {
                    self.partial = true;
                }
            }
        }
        for ((mint, _), group) in &mut out {
            group.retain(|y, _| !conflicts.contains(&(mint.clone(), y.clone())));
        }
        out
    }
}
