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

#[path = "sync_intent.rs"]
mod intent;
pub use intent::{JobRequest, Persisted, Proposal, completed_records, intent_timestamp};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Request {
    Read {
        tags: Vec<String>,
        #[serde(default)]
        known: BTreeMap<String, String>,
    },
    Write {
        tag: String,
        content: Value,
        #[serde(default)]
        after: Option<Revision>,
        #[serde(default, rename = "intentAt")]
        intent_at: Option<u64>,
    },
}
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct Revision {
    pub at: u64,
    pub id: String,
}
impl From<&NostrEvent> for Revision {
    fn from(event: &NostrEvent) -> Self {
        Self {
            at: event.created_at,
            id: event.id.clone(),
        }
    }
}

#[derive(Serialize)]
pub struct Record {
    pub tag: String,
    pub at: u64,
    pub id: String,
    pub content: Value,
}
impl Record {
    pub fn new(tag: String, revision: Revision, content: Value) -> Self {
        Self {
            tag,
            at: revision.at,
            id: revision.id,
            content,
        }
    }
}

#[derive(Serialize)]
pub struct ResultMessage {
    pub req: String,
    pub status: String,
    pub records: Vec<Record>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignerMessage {
    pub req: String,
    pub call: String,
    pub account: String,
    pub operation: String,
    pub data: String,
    pub expires_at: u64,
    pub weight: u8,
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
fn later(at: u64, id: &str, previous_at: u64, previous_id: &str) -> bool {
    at > previous_at || (at == previous_at && id < previous_id)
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
    if events
        .get(tag)
        .is_none_or(|old| later(event.created_at, &event.id, old.created_at, &old.id))
    {
        events.insert(tag.clone(), event);
    }
}

#[derive(Default)]
pub struct Ledger {
    // Up to 16 application records per admitted account. No plaintext is retained.
    entries: BTreeMap<(String, String), Entry>,
}
#[derive(Default)]
struct Entry {
    attempt: Option<u64>,
    latest: Option<(Revision, Option<[u8; 32]>)>,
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
    ) -> Result<Option<Revision>, &'static str> {
        let entry = self.entry(account, tag).ok_or("busy")?;
        if let Some((revision, Some(known))) = &entry.latest
            && *known == digest
        {
            return Ok(Some(revision.clone()));
        }
        if entry
            .attempt
            .is_some_and(|at| now.saturating_sub(at) < INTERVAL)
        {
            return Err("rate-limited");
        }
        entry.attempt = Some(now);
        Ok(None)
    }
    pub fn finished(&mut self, account: &str, tag: &str, now: u64) {
        if let Some(entry) = self.entry(account, tag) {
            entry.attempt = Some(now);
        }
    }
    pub fn observe(
        &mut self,
        account: &str,
        tag: &str,
        revision: Revision,
        digest: Option<[u8; 32]>,
    ) {
        let Some(entry) = self.entry(account, tag) else {
            return;
        };
        if let Some((latest, known)) = &mut entry.latest {
            if revision == *latest {
                if digest.is_some() {
                    *known = digest;
                }
                return;
            }
            if !later(revision.at, &revision.id, latest.at, &latest.id) {
                return;
            }
        }
        entry.latest = Some((revision, digest));
    }
    pub fn timestamp(&mut self, account: &str, tag: &str, now: u64) -> u64 {
        self.entry(account, tag)
            .and_then(|entry| entry.latest.as_ref())
            .map_or(now, |(rev, _)| now.max(rev.at.saturating_add(1)))
    }
    pub fn first_oversized(&mut self, account: &str, tag: &str) -> bool {
        self.entry(account, tag)
            .is_some_and(|e| !std::mem::replace(&mut e.oversized, true))
    }
}

#[cfg(test)]
#[path = "sync_test.rs"]
mod tests;
