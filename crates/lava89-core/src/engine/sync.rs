//! Private application records. Relay and signer effects stay in the Worker.
use lava89_protocol::{NostrEvent, UnsignedNostrEvent, VerificationResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const KIND: u64 = 30078;
pub const CAP: usize = 32 * 1024;
pub const INTERVAL: u64 = 60_000;
pub const MAX_TAGS: usize = 16;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Request {
    Read { tags: Vec<String> },
    Write { tag: String, content: Value },
}
#[derive(Serialize)]
pub struct Record {
    pub tag: String,
    pub at: u64,
    pub id: String,
    pub content: Value,
}

pub fn valid_tag(tag: &str) -> bool {
    let mut parts = tag.split(':');
    let component = |s: &str| {
        !s.is_empty()
            && s.len() <= 48
            && s.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
    };
    parts.next() == Some("lava89")
        && parts.next().is_some_and(component)
        && parts.next().is_some_and(component)
        && parts.next().is_none()
}

pub fn canonical(value: &Value) -> String {
    // serde_json's default map order is lexicographic; recursively sort even if
    // another dependency enables preserve_order.
    fn sorted(value: &Value) -> Value {
        match value {
            Value::Object(map) => {
                let ordered: BTreeMap<_, _> =
                    map.iter().map(|(k, v)| (k.clone(), sorted(v))).collect();
                Value::Object(ordered.into_iter().collect())
            }
            Value::Array(items) => Value::Array(items.iter().map(sorted).collect()),
            other => other.clone(),
        }
    }
    sorted(value).to_string()
}
pub fn hash(text: &str) -> [u8; 32] {
    Sha256::digest(text.as_bytes()).into()
}
pub fn unsigned(account: &str, tag: &str, at: u64, encrypted: String) -> UnsignedNostrEvent {
    UnsignedNostrEvent {
        pubkey: account.into(),
        created_at: at,
        kind: KIND,
        tags: vec![vec!["d".into(), tag.into()]],
        content: encrypted,
    }
}
pub fn newest(
    events: &mut BTreeMap<String, NostrEvent>,
    event: NostrEvent,
    account: &str,
    tags: &[String],
) {
    if event.pubkey != account || event.kind != KIND || event.content.len() > CAP {
        return;
    }
    let mut ds = event
        .tags
        .iter()
        .filter(|t| t.first().is_some_and(|s| s == "d"));
    let Some(tag) = ds.next().and_then(|t| t.get(1)) else {
        return;
    };
    if ds.next().is_some()
        || !tags.contains(tag)
        || !matches!(
            lava89_protocol::verify_event(&event),
            VerificationResult::Ok(_)
        )
    {
        return;
    }
    if events.get(tag).is_none_or(|old| {
        event.created_at > old.created_at
            || (event.created_at == old.created_at && event.id < old.id)
    }) {
        events.insert(tag.clone(), event);
    }
}

#[derive(Default)]
pub struct Ledger {
    // At most 32 accounts x 16 application records. No plaintext is retained.
    entries: BTreeMap<(String, String), Entry>,
}
#[derive(Default)]
struct Entry {
    attempt: Option<u64>,
    sent: Option<[u8; 32]>,
    oversized: bool,
}
impl Ledger {
    fn entry(&mut self, account: &str, tag: &str) -> Option<&mut Entry> {
        let key = (account.to_owned(), tag.to_owned());
        if !self.entries.contains_key(&key)
            && (self.entries.len() >= 512
                || self.entries.keys().filter(|(a, _)| a == account).count() >= MAX_TAGS)
        {
            return None;
        }
        Some(self.entries.entry(key).or_default())
    }
    pub fn admit(
        &mut self,
        account: &str,
        tag: &str,
        digest: [u8; 32],
        now: u64,
    ) -> Result<(), &'static str> {
        let entry = self.entry(account, tag).ok_or("busy")?;
        if entry.sent == Some(digest) {
            return Err("unchanged");
        }
        if entry
            .attempt
            .is_some_and(|at| now.saturating_sub(at) < INTERVAL)
        {
            return Err("rate-limited");
        }
        entry.attempt = Some(now);
        Ok(())
    }
    pub fn finished(&mut self, account: &str, tag: &str, now: u64) {
        if let Some(entry) = self.entry(account, tag) {
            entry.attempt = Some(now);
        }
    }
    pub fn sent(&mut self, account: &str, tag: &str, digest: [u8; 32]) {
        if let Some(entry) = self.entry(account, tag) {
            entry.sent = Some(digest);
        }
    }
    pub fn observed(&mut self, account: &str, tag: &str, digest: [u8; 32]) {
        self.sent(account, tag, digest);
    }
    pub fn first_oversized(&mut self, account: &str, tag: &str) -> bool {
        self.entry(account, tag)
            .is_some_and(|e| !std::mem::replace(&mut e.oversized, true))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn self_encrypted_content_rejects_other_key() {
        use lava89_nips::{keys::SecretKey, nip44};
        let owner = SecretKey::from_bytes([1; 32]).unwrap();
        let other = SecretKey::from_bytes([2; 32]).unwrap();
        let own = nip44::conversation_key(&owner, &owner.public_bytes()).unwrap();
        let wrong = nip44::conversation_key(&other, &owner.public_bytes()).unwrap();
        let encrypted = nip44::encrypt("private layout", &own, &[3; 32]).unwrap();
        assert_eq!(nip44::decrypt(&encrypted, &own).unwrap(), "private layout");
        assert!(nip44::decrypt(&encrypted, &wrong).is_err());
    }
    #[test]
    fn canonical_hash_and_rate_limit() {
        let mut ledger = Ledger::default();
        let a = "account";
        let tag = "lava89:wm:wide";
        let first = hash(&canonical(&serde_json::json!({"b":2,"a":1})));
        assert_eq!(first, hash(&canonical(&serde_json::json!({"a":1,"b":2}))));
        assert!(ledger.admit(a, tag, first, 0).is_ok());
        ledger.sent(a, tag, first);
        assert_eq!(ledger.admit(a, tag, first, 60000), Err("unchanged"));
        assert_eq!(ledger.admit(a, tag, [9; 32], 59999), Err("rate-limited"));
        assert!(ledger.admit(a, tag, [9; 32], 60000).is_ok());
        assert!(ledger.admit(a, "lava89:wm:phone", [9; 32], 1).is_ok());
        assert!(ledger.first_oversized(a, tag));
        assert!(!ledger.first_oversized(a, tag));
        assert!(valid_tag(tag));
        assert!(!valid_tag("lava89:wm:wide:extra"));
    }
}
