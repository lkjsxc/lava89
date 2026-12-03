//! Setup policy: only explicitly accepted, active sat keysets supporting P2PK and DLEQ.
use super::{mint_url, point};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MintPreview {
    pub url: String,
    pub keysets: Vec<String>,
    pub key_fingerprint: String,
}

pub fn mint_preview(url: &str, info: &Value, sets: &Value, keys: &Value) -> Option<MintPreview> {
    mint_url(url)?;
    if info["nuts"]["11"]["supported"] != true || info["nuts"]["12"]["supported"] != true {
        return None;
    }
    let entries = sets["keysets"].as_array()?;
    let active = keys["keysets"].as_array()?;
    if entries.len() > 256 || active.len() > 256 {
        return None;
    }
    let mut ids = BTreeMap::new();
    for set in entries {
        if set["active"] != true || set["unit"] != "sat" {
            continue;
        }
        let id = set["id"].as_str()?;
        if !((id.len() == 16 && id.starts_with("00")) || (id.len() == 66 && id.starts_with("01")))
            || !id
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        {
            return None;
        }
        let mut matching = active
            .iter()
            .filter(|k| k["id"] == id && k["unit"] == "sat");
        let denominations = matching.next()?["keys"].as_object()?;
        if matching.next().is_some() || denominations.is_empty() || denominations.len() > 64 {
            return None;
        }
        for (amount, key) in denominations {
            if !amount.parse::<u64>().ok()?.is_power_of_two() || !point(key.as_str()?) {
                return None;
            }
        }
        if ids
            .insert(id.to_owned(), (denominations, &set["input_fee_ppk"]))
            .is_some()
        {
            return None;
        }
    }
    let fingerprint = Sha256::digest(serde_json::to_vec(&ids).ok()?);
    (!ids.is_empty()).then(|| MintPreview {
        url: url.into(),
        keysets: ids.into_keys().collect(),
        key_fingerprint: lava89_nips::hex(&fingerprint),
    })
}

/// Accept a fresh host RNG sample only if it is a distinct, even-Y scalar.
pub fn setup_key(bytes: [u8; 32], account: &str) -> Option<(super::SecretText, String)> {
    use k256::{SecretKey, elliptic_curve::sec1::ToEncodedPoint};
    let bytes = zeroize::Zeroizing::new(bytes);
    let key = SecretKey::from_slice(&bytes[..]).ok()?;
    let encoded = key.public_key().to_encoded_point(true);
    let encoded = encoded.as_bytes();
    let public = lava89_nips::hex(&encoded[1..]);
    if encoded[0] != 2 || public == account {
        return None;
    }
    Some((super::SecretText::new(lava89_nips::hex(&bytes[..])), public))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn preflight_requires_supported_nuts_and_active_sat_keys() {
        let url = "https://mint.example";
        let info = json!({"nuts":{"11":{"supported":true},"12":{"supported":true}}});
        let sets = json!({"keysets":[{"id":"0000000000000001","unit":"sat","active":true}]});
        let keys = json!({"keysets":[{"id":"0000000000000001","unit":"sat","keys":{"1":"0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"}}]});
        assert!(mint_preview(url, &info, &sets, &keys).is_some());
        assert!(mint_preview(url, &json!({}), &sets, &keys).is_none());
        assert!(mint_preview(url, &info, &sets, &json!({})).is_none());
    }
}
