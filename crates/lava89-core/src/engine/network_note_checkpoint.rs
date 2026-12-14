//! Bounded signed-note checkpoint encoding and validation.
use super::*;
use crate::engine::settings::strict_relay;

const STORAGE_PREFIX: &str = "note-outbox:";

pub fn storage_key(account: &str) -> String {
    format!("{STORAGE_PREFIX}{account}")
}

pub fn storage_account(key: &str) -> Option<&str> {
    key.strip_prefix(STORAGE_PREFIX)
        .filter(|value| lava89_protocol::is_pubkey(value))
}

pub struct Checkpoint {
    pub revision: u64,
    pub rows: Vec<(String, String)>,
}
pub struct Merge {
    pub raw: String,
    pub settled: Vec<Status>,
    pub redirects: Vec<(String, String)>,
}

impl NoteOutbox {
    pub(crate) fn status_owner(&self, id: &str) -> Option<&str> {
        self.entries.get(id).map(|e| e.account.as_str())
    }
    pub(in crate::engine) fn first_checkpoint_pending(&self, id: &str) -> bool {
        self.entries
            .get(id)
            .is_some_and(|e| e.status.phase == Phase::Sending && e.checkpoint > self.committed)
    }

    pub(in crate::engine) fn checkpointing_key(&self, key: &str) -> bool {
        self.entries
            .iter()
            .any(|(id, e)| e.status.key == key && self.first_checkpoint_pending(id))
    }

    pub fn snapshot(&self) -> Option<Checkpoint> {
        if self.revision == self.committed {
            return None;
        }
        let mut accounts = BTreeMap::<_, Vec<_>>::new();
        for e in self.entries.values().filter(|e| e.dirty > self.committed) {
            accounts.entry(e.account.as_str()).or_default().push(e);
        }
        if accounts.is_empty() {
            return None;
        }
        Some(Checkpoint {
            revision: self.revision,
            rows: accounts
                .into_iter()
                .filter_map(|(a, es)| Some((storage_key(a), serde_json::to_string(&es).ok()?)))
                .collect(),
        })
    }

    pub fn committed(&mut self, revision: u64) {
        self.committed = self.committed.max(revision);
        for entry in self.entries.values_mut() {
            if entry.dirty <= self.committed {
                entry.accepting = None;
            }
        }
        prune(&mut self.entries, |entry| entry.dirty <= self.committed);
    }

    pub(in crate::engine) fn first_checkpoints(&self, revision: u64) -> Vec<String> {
        self.entries
            .iter()
            .filter(|(_, entry)| {
                entry.status.phase == Phase::Sending
                    && entry.checkpoint > self.committed
                    && entry.checkpoint <= revision
            })
            .map(|(id, _)| id.clone())
            .collect()
    }

    pub(in crate::engine) fn abandon_checkpoint(&mut self, revision: u64) -> Vec<String> {
        let ids = self.first_checkpoints(revision);
        for id in &ids {
            self.entries.remove(id);
        }
        ids
    }

    pub fn restore(&mut self, account: &str, raw: &str) -> bool {
        let Some(entries) = decode(raw) else {
            return false;
        };
        let mut valid = true;
        for mut e in entries.into_iter().take(MAX_PENDING + MAX_SETTLED) {
            let id = &e.status.id;
            if e.account != account
                || !lava89_protocol::is_event_id(id)
                || !(e.status.key == *id || valid_key(&e.status.key))
                || e.routes.len() > 128
                || e.hard.len() > 128
                || e.status.deliveries.len() > 128
                || e.routes
                    .iter()
                    .any(|d| strict_relay(&d.url).as_deref() != Some(&d.url))
                || e.event
                    .as_ref()
                    .or(e.refused_event.as_ref())
                    .is_some_and(|event| {
                        event.id != *id
                            || event.pubkey != account
                            || event.kind != 1
                            || (e.event.is_some() && !self.admit(event))
                            || !matches!(
                                lava89_protocol::verify_event(event),
                                lava89_protocol::VerificationResult::Ok(_)
                            )
                    })
            {
                valid = false;
                continue;
            }
            if e.event.is_some() {
                e.status.phase = Phase::Retrying;
                e.restored = true;
                e.bytes = e.event.as_ref().map_or(0, encoded_len);
            }
            self.entries.insert(id.clone(), e);
        }
        prune(&mut self.entries, |_| true);
        trim_refused_bodies(&mut self.entries);
        valid
    }
}

pub(super) fn decode(raw: &str) -> Option<Vec<Entry>> {
    if raw.len() > MAX_BYTES + 8 * 1024 * 1024 {
        return None;
    }
    let entries: Vec<Entry> = serde_json::from_str(raw).ok()?;
    (entries.len() <= MAX_PENDING + MAX_SETTLED).then_some(entries)
}

pub(super) fn encoded_len(event: &NostrEvent) -> usize {
    serde_json::to_vec(event).map_or(MAX_BYTES, |bytes| bytes.len())
}

// Prefer pending bodies within the existing byte budget, then the newest refusals.
pub(super) fn trim_refused_bodies(entries: &mut BTreeMap<String, Entry>) {
    if !entries.values().any(|entry| entry.refused_event.is_some()) {
        return;
    }
    let mut remaining = MAX_BYTES.saturating_sub(
        entries
            .values()
            .map(|e| {
                if e.cache_write.is_some() || e.accepting.is_some() {
                    e.bytes
                } else {
                    e.event.as_ref().map_or(0, encoded_len)
                }
            })
            .sum(),
    );
    let mut refused: Vec<_> = entries
        .values_mut()
        .filter(|e| e.refused_event.is_some())
        .collect();
    refused.sort_by_key(|e| std::cmp::Reverse(e.changed));
    for entry in refused {
        let size = entry.refused_event.as_ref().map_or(0, encoded_len);
        if size <= remaining {
            remaining -= size;
        } else {
            entry.refused_event = None;
        }
    }
}

pub(super) fn prune(entries: &mut BTreeMap<String, Entry>, committed: impl Fn(&Entry) -> bool) {
    let mut finished: Vec<_> = entries
        .values()
        .filter(|e| e.event.is_none() && e.cache_write.is_none() && committed(e))
        .map(|e| (e.changed, e.status.id.clone()))
        .collect();
    finished.sort();
    let excess = finished.len().saturating_sub(MAX_SETTLED);
    for (_, id) in finished.into_iter().take(excess) {
        entries.remove(&id);
    }
}

/// Update only this writer's changed notes, within the account transaction.
/// An older graph cannot replace another graph's settled body. A new draft key
/// can follow a refusal when two attempts sign the same body in the same second.
pub fn merge(raw: Option<&str>, updates: &str) -> Option<Merge> {
    let mut entries: BTreeMap<_, _> = decode(raw.unwrap_or("[]"))?
        .into_iter()
        .map(|e| (e.status.id.clone(), e))
        .collect();
    let mut settled = vec![];
    let mut redirects = vec![];
    for e in decode(updates)? {
        if let Some(current) = entries
            .values()
            .find(|current| current.status.key == e.status.key && current.status.id != e.status.id)
        {
            // A stale graph may have signed the same draft with a later timestamp.
            redirects.push((e.status.id, serde_json::to_string(&[current]).ok()?));
            continue;
        }
        // Neither writer's clock orders evidence of a relay accepting this exact ID.
        if let Some(current) = entries.get(&e.status.id)
            && current.status.accepted()
            && !e.status.accepted()
        {
            settled.push(current.status.clone());
            continue;
        }
        if e.event.is_some()
            && let Some(current) = entries.get(&e.status.id).filter(|row| {
                let explicit_retry = row.status.phase == Phase::Refused
                    && e.retry_from == Some(row.changed)
                    && e.status.key == row.status.key;
                row.event.is_none()
                    && !explicit_retry
                    && (row.status.phase != Phase::Refused
                        || row.status.key == e.status.key
                        || row.changed >= e.changed)
            })
        {
            settled.push(current.status.clone());
        } else {
            entries.insert(e.status.id.clone(), e);
        }
    }
    prune(&mut entries, |_| true);
    trim_refused_bodies(&mut entries);
    if entries.values().filter(|e| e.event.is_some()).count() > MAX_PENDING {
        return None;
    }
    let raw = serde_json::to_string(&entries.into_values().collect::<Vec<_>>()).ok()?;
    (raw.len() <= MAX_BYTES + 8 * 1024 * 1024).then_some(Merge {
        raw,
        settled,
        redirects,
    })
}
