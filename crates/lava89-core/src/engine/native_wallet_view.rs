//! Wallet public projection and NUT-07 response reconciliation.
use super::{mint_url, point, sat, unit};
use k256::PublicKey;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
pub const MAX_EVENTS: usize = 512;
pub const MAX_PROOFS: usize = 4096;
pub const MAX_MINTS: usize = 16;
pub(super) const MAX_AMOUNT: u64 = 1 << 40;

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Mint {
    pub url: String,
    pub unit: String,
    pub available: u64,
    pub pending: u64,
    pub unverified: u64,
    pub spent: u64,
    pub verification: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<&'static str>,
}
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub phase: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pubkey: Option<String>,
    pub relays: Vec<String>,
    pub mints: Vec<InfoMint>,
}
#[derive(Serialize)]
pub struct InfoMint {
    pub url: String,
    pub units: Vec<String>,
}
#[derive(Serialize)]
pub struct Activity {
    pub id: String,
    pub at: u64,
    pub direction: String,
    pub amount: u64,
    pub unit: String,
    pub redeemed: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recipient: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fee: Option<u64>,
}
pub type Groups = BTreeMap<(String, String), BTreeMap<String, u64>>;
pub fn info(tags: &[Vec<String>]) -> Info {
    let mut out = Info {
        phase: "missing",
        ..Default::default()
    };
    for tag in tags {
        let Some(v) = tag.get(1) else { continue };
        match tag.first().map(String::as_str) {
            Some("relay") => {
                if let Some(url) = crate::engine::settings::strict_relay(v)
                    && !out.relays.contains(&url)
                {
                    out.relays.push(url);
                }
            }
            Some("mint") => {
                if mint_url(v).is_some() {
                    let units = tag[2..]
                        .iter()
                        .filter(|u| unit(u))
                        .cloned()
                        .collect::<Vec<_>>();
                    out.mints.push(InfoMint {
                        url: v.clone(),
                        units: if units.is_empty() { vec![sat()] } else { units },
                    });
                }
            }
            Some("pubkey") if lava89_protocol::is_pubkey(v) && point(&format!("02{v}")) => {
                out.pubkey = Some(v.clone());
            }
            _ => {}
        }
    }
    out.phase = if out.pubkey.is_some() && !out.mints.is_empty() && !out.relays.is_empty() {
        "ready"
    } else {
        "invalid"
    };
    out
}
pub fn balance(
    url: String,
    unit: String,
    proofs: BTreeMap<String, u64>,
    response: Option<&Value>,
) -> Mint {
    let mut mint = Mint {
        url,
        unit,
        verification: "verified",
        ..Default::default()
    };
    let states = response.and_then(|r| r["states"].as_array());
    for (y, amount) in proofs {
        let matches: Vec<_> = states
            .into_iter()
            .flatten()
            .filter(|v| v["Y"].as_str() == Some(&y))
            .collect();
        match (
            matches.len(),
            matches.first().and_then(|v| v["state"].as_str()),
        ) {
            (1, Some("UNSPENT")) => mint.available += amount,
            (1, Some("PENDING")) => mint.pending += amount,
            (1, Some("SPENT")) => mint.spent += amount,
            _ => {
                mint.unverified += amount;
                mint.verification = "failed";
                mint.error = Some("network");
            }
        }
    }
    mint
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
