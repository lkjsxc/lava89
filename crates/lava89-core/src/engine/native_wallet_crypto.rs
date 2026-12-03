//! The narrow NUT-00/11/12 primitives used by receive. No network or RNG ownership.
use super::{SecretText, hash_to_curve};
use k256::{
    AffinePoint, ProjectivePoint, PublicKey, Scalar, SecretKey,
    elliptic_curve::{group::Group, sec1::ToEncodedPoint},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Clone, Serialize, Deserialize)]
pub struct Dleq {
    pub e: SecretText,
    pub s: SecretText,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r: Option<SecretText>,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct CashProof {
    pub id: String,
    pub amount: u64,
    pub secret: SecretText,
    #[serde(rename = "C")]
    pub c: String,
    pub dleq: Dleq,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub witness: Option<SecretText>,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct OutputSecret {
    pub id: String,
    pub amount: u64,
    pub secret: SecretText,
    pub r: SecretText,
    pub key: String,
    #[serde(rename = "B_")]
    pub b: String,
}
#[derive(Deserialize)]
pub struct Promise {
    pub id: String,
    pub amount: u64,
    #[serde(rename = "C_")]
    pub c: String,
    pub dleq: Dleq,
}
fn point(s: &str) -> Option<ProjectivePoint> {
    Some(ProjectivePoint::from(
        *PublicKey::from_sec1_bytes(&lava89_nips::unhex::<33>(s).ok()?)
            .ok()?
            .as_affine(),
    ))
}
fn scalar(s: &str) -> Option<Scalar> {
    let bytes = zeroize::Zeroizing::new(lava89_nips::unhex::<32>(s).ok()?);
    Some(*SecretKey::from_slice(&bytes[..]).ok()?.to_nonzero_scalar())
}
fn encode(p: ProjectivePoint, compressed: bool) -> Option<String> {
    if bool::from(p.is_identity()) {
        return None;
    }
    Some(lava89_nips::hex(
        AffinePoint::from(p).to_encoded_point(compressed).as_bytes(),
    ))
}
fn y(secret: &str) -> Option<ProjectivePoint> {
    point(&hash_to_curve(secret)?)
}
fn verify(b: ProjectivePoint, c: ProjectivePoint, key: ProjectivePoint, dleq: &Dleq) -> Option<()> {
    let e = scalar(&dleq.e)?;
    let s = scalar(&dleq.s)?;
    let r1 = ProjectivePoint::GENERATOR * s - key * e;
    let r2 = b * s - c * e;
    let mut h = Sha256::new();
    for p in [r1, r2, key, c] {
        h.update(encode(p, false)?.as_bytes());
    }
    (lava89_nips::hex(&h.finalize()) == *dleq.e).then_some(())
}
pub fn proof_lock(secret: &str, pubkey: &str) -> Option<()> {
    // Only the simple SIG_INPUTS lock: do not accept refund paths, extra keys
    // or multisignature/SIG_ALL until their semantics are supported.
    let parsed: serde_json::Value = serde_json::from_str(secret).ok()?;
    let parts = parsed.as_array()?;
    let body = parts.get(1)?.as_object()?;
    if parts.len() != 2
        || parts[0] != "P2PK"
        || body
            .keys()
            .any(|k| !matches!(k.as_str(), "nonce" | "data" | "tags"))
        || body.get("data")?.as_str()? != format!("02{pubkey}")
        || lava89_nips::unhex::<32>(body.get("nonce")?.as_str()?).is_err()
        || body.get("tags").is_some_and(|tags| {
            tags != &serde_json::json!([])
                && tags != &serde_json::json!([["sigflag", "SIG_INPUTS"]])
        })
    {
        return None;
    }
    Some(())
}
impl CashProof {
    pub fn verify(&self, key: &str) -> Option<()> {
        let r = scalar(self.dleq.r.as_ref()?)?;
        let key = point(key)?;
        verify(
            y(&self.secret)? + ProjectivePoint::GENERATOR * r,
            point(&self.c)? + key * r,
            key,
            &self.dleq,
        )
    }
    pub fn lock(&self, pubkey: &str) -> Option<()> {
        proof_lock(&self.secret, pubkey)
    }
    pub fn witness(&mut self, key: &lava89_nips::keys::SecretKey, aux: &[u8; 32]) -> Option<()> {
        self.lock(&key.public_key())?;
        let sig = key
            .sign(&Sha256::digest(self.secret.as_bytes()), aux)
            .ok()?;
        self.witness = Some(SecretText::new(
            serde_json::json!({"signatures":[lava89_nips::hex(&sig)]}).to_string(),
        ));
        Some(())
    }
}
impl OutputSecret {
    pub fn new(
        id: String,
        amount: u64,
        key: String,
        secret: [u8; 32],
        randomness: [u8; 32],
    ) -> Option<Self> {
        let secret = zeroize::Zeroizing::new(secret);
        let randomness = zeroize::Zeroizing::new(randomness);
        let secret = SecretText::new(lava89_nips::hex(&secret[..]));
        Self::with_secret(id, amount, key, secret, *randomness)
    }
    pub fn locked(
        id: String,
        amount: u64,
        key: String,
        recipient: &str,
        nonce: [u8; 32],
        randomness: [u8; 32],
    ) -> Option<Self> {
        point(&format!("02{recipient}"))?;
        let secret = SecretText::new(serde_json::json!(["P2PK", {"nonce":lava89_nips::hex(&nonce),"data":format!("02{recipient}")}]).to_string());
        Self::with_secret(id, amount, key, secret, randomness)
    }
    fn with_secret(
        id: String,
        amount: u64,
        key: String,
        secret: SecretText,
        randomness: [u8; 32],
    ) -> Option<Self> {
        let randomness = zeroize::Zeroizing::new(randomness);
        let r = SecretText::new(lava89_nips::hex(&randomness[..]));
        let b = encode(y(&secret)? + ProjectivePoint::GENERATOR * scalar(&r)?, true)?;
        point(&key)?;
        Some(Self {
            id,
            amount,
            secret,
            r,
            key,
            b,
        })
    }
    pub fn blinded(&self) -> serde_json::Value {
        serde_json::json!({"id":self.id,"amount":self.amount,"B_":self.b})
    }
    pub fn unblind(&self, mut signature: Promise) -> Option<CashProof> {
        if signature.id != self.id || signature.amount != self.amount || signature.dleq.r.is_some()
        {
            return None;
        }
        let b = point(&self.b)?;
        let c = point(&signature.c)?;
        let key = point(&self.key)?;
        verify(b, c, key, &signature.dleq)?;
        let r = scalar(&self.r)?;
        if b != y(&self.secret)? + ProjectivePoint::GENERATOR * r {
            return None;
        }
        signature.dleq.r = Some(self.r.clone());
        let proof = CashProof {
            id: self.id.clone(),
            amount: self.amount,
            secret: self.secret.clone(),
            c: encode(c - key * r, true)?,
            dleq: signature.dleq,
            witness: None,
        };
        proof.verify(&self.key)?;
        Some(proof)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unblind_and_reject_corrupted_dleq() {
        assert!(round_trip().is_some());
    }
    fn round_trip() -> Option<()> {
        let a = Scalar::from(7u64);
        let key = ProjectivePoint::GENERATOR * a;
        let output = OutputSecret::new("00".into(), 8, encode(key, true)?, [4; 32], [5; 32])?;
        let b = point(&output.b)?;
        let c = b * a;
        let r = Scalar::from(17u64);
        let mut h = Sha256::new();
        for p in [ProjectivePoint::GENERATOR * r, b * r, key, c] {
            h.update(encode(p, false)?.as_bytes());
        }
        let e = SecretText::new(lava89_nips::hex(&h.finalize()));
        let s = SecretText::new(lava89_nips::hex(&(r + scalar(&e)? * a).to_bytes()));
        let sig = Promise {
            id: "00".into(),
            amount: 8,
            c: encode(c, true)?,
            dleq: Dleq { e, s, r: None },
        };
        let mut proof = output.unblind(sig)?;
        assert_eq!(point(&proof.c), Some(y(&proof.secret)? * a));
        assert!(proof.verify(&output.key).is_some());
        proof.dleq.e = SecretText::new("01".repeat(32));
        assert!(proof.verify(&output.key).is_none());
        Some(())
    }
}
