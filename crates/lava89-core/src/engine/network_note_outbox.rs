use super::*;
use crate::engine::{protocol::Delivery, publication_plan::Destination};
use serde::{Deserialize, Serialize};
#[path = "network_note_checkpoint.rs"]
mod checkpoint;
pub use checkpoint::{Checkpoint, merge, storage_account, storage_key};
use checkpoint::{encoded_len, trim_refused_bodies};
#[path = "network_note_admission.rs"]
mod admission;
#[path = "network_note_authority.rs"]
mod authority;
#[path = "network_note_residency.rs"]
mod residency;
#[path = "network_note_retry.rs"]
mod retry;
use retry::{delay, permanent};
#[cfg(test)]
#[path = "network_note_outbox_test.rs"]
mod tests;
const MAX_PENDING: usize = 64;
const MAX_SETTLED: usize = 64;
const MAX_BYTES: usize = 12 * 1024 * 1024;
pub fn valid_key(key: &str) -> bool {
    key.len() == 36 && key.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Sending,
    Retrying,
    Sent,
    Refused,
    Discarded,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Status {
    pub key: String,
    pub id: String,
    pub phase: Phase,
    pub attempts: u32,
    pub deliveries: Vec<Delivery>,
    #[serde(skip)]
    pub retry_ready: bool,
    #[serde(default)]
    pub(in crate::engine) suppress_recovery: bool,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    status: Status,
    account: String,
    changed: u64,
    event: Option<NostrEvent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    refused_event: Option<NostrEvent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    retry_from: Option<u64>,
    routes: Vec<Destination>,
    hard: BTreeMap<String, Delivery>,
    #[serde(skip)]
    ready_at: u64,
    #[serde(skip)]
    ready_relay: Option<String>, // One open-socket retry hint before the ordinary deadline.
    #[serde(skip)]
    checkpoint: u64,
    #[serde(skip)]
    dirty: u64,
    #[serde(skip)]
    restored: bool,
    #[serde(default)]
    bytes: usize,
    // Unwritten confirmations share the pending body limit and never go on the wire.
    #[serde(skip)]
    cache_write: Option<crate::store::compact::Lease>,
    #[serde(skip)]
    accepting: Option<NostrEvent>,
}

/// At most 64 signed notes (12 MiB serialized) and the last 64 settled statuses.
#[derive(Default)]
pub struct NoteOutbox {
    pub enabled: bool,
    delivery_owners: Option<BTreeSet<String>>,
    entries: BTreeMap<String, Entry>,
    revision: u64,
    committed: u64,
}

impl NoteOutbox {
    pub(in crate::engine) fn stage(
        &mut self,
        event: &NostrEvent,
        key: Option<String>,
        routes: &[Destination],
        now: u64,
    ) {
        if !self.enabled {
            return;
        }
        self.revision += 1;
        self.entries.insert(
            event.id.clone(),
            Entry {
                status: Status {
                    key: key.unwrap_or_else(|| event.id.clone()),
                    id: event.id.clone(),
                    phase: Phase::Sending,
                    attempts: 1,
                    deliveries: vec![],
                    retry_ready: false,
                    suppress_recovery: false,
                },
                account: event.pubkey.clone(),
                changed: now,
                event: Some(event.clone()),
                refused_event: None,
                retry_from: None,
                routes: routes
                    .iter()
                    .filter(|d| d.state == "pending")
                    .cloned()
                    .collect(),
                hard: BTreeMap::new(),
                ready_at: 0,
                ready_relay: None,
                checkpoint: self.revision,
                dirty: self.revision,
                restored: false,
                bytes: encoded_len(event),
                cache_write: None,
                accepting: None,
            },
        );
        trim_refused_bodies(&mut self.entries);
    }

    pub fn pending(&self, id: &str) -> bool {
        self.entries.get(id).is_some_and(|e| e.event.is_some())
    }
    /// The page's draft key while the note waits for a relay; none when the page gave no key.
    pub fn draft_key(&self, id: &str) -> Option<&str> {
        let e = (self.entries.get(id)).filter(|e| e.event.is_some() && e.status.key != id)?;
        Some(&e.status.key)
    }

    pub fn known(&self, account: &str, key: &str) -> bool {
        self.entries
            .values()
            .any(|e| e.account == account && e.status.key == key)
    }

    pub fn statuses(&self, keys: &[String]) -> Vec<Status> {
        self.entries
            .values()
            .filter(|e| {
                keys.contains(&e.status.key)
                    && !(e.status.phase == Phase::Sending && e.checkpoint > self.committed)
            })
            .map(|e| {
                let mut status = e.status.clone();
                status.retry_ready = e.waiting_to_retry() || e.refused_event.is_some();
                if e.checkpoint > self.committed && status.phase == Phase::Discarded {
                    status.phase = Phase::Retrying;
                }
                status
            })
            .collect()
    }

    fn settle(&mut self, id: &str, phase: Phase, deliveries: Vec<Delivery>, now: u64) {
        let Some(e) = self.entries.get_mut(id).filter(|e| e.event.is_some()) else {
            return;
        };
        self.revision += 1;
        e.status.phase = phase;
        e.status.suppress_recovery |= phase == Phase::Discarded;
        e.checkpoint = self.revision;
        e.dirty = self.revision;
        e.status.deliveries = deliveries;
        match phase {
            Phase::Sent => e.accepting = e.event.take(),
            Phase::Refused if !e.status.suppress_recovery => e.refused_event = e.event.take(),
            _ => e.event = None,
        }
        e.retry_from = None;
        e.routes.clear();
        e.hard.clear();
        e.changed = now;
    }

    pub(in crate::engine) fn accepted(&mut self, id: &str, deliveries: &[Delivery], now: u64) {
        if deliveries.iter().any(|d| d.state == "accepted") {
            self.settle(id, Phase::Sent, deliveries.to_vec(), now);
        }
    }

    pub(in crate::engine) fn finished(
        &mut self,
        id: &str,
        deliveries: &[Delivery],
        all_routes: &[Delivery],
        recovery_only: bool,
        now: u64,
    ) {
        self.accepted(id, deliveries, now);
        let Some(e) = self.entries.get_mut(id).filter(|e| e.event.is_some()) else {
            return;
        };
        for d in deliveries.iter().filter(|d| permanent(d).is_some()) {
            e.hard.insert(d.relay.clone(), d.clone());
        }
        let no_retryable_route = !all_routes.is_empty()
            && all_routes
                .iter()
                .all(|d| d.state == "skipped" || e.hard.contains_key(&d.relay))
            && (!recovery_only || e.routes.iter().all(|d| e.hard.contains_key(&d.url)));
        if e.hard.values().any(|d| permanent(d) == Some("invalid"))
            || (!e.hard.is_empty() && no_retryable_route)
        {
            let hard = e.hard.values().cloned().collect();
            self.settle(id, Phase::Refused, hard, now);
            return;
        }
        e.ready_at = now.saturating_add(delay(id, e.status.attempts));
        e.ready_relay = None;
        e.status.phase = Phase::Retrying;
        e.status.deliveries = deliveries.to_vec();
        self.revision += 1;
        e.dirty = self.revision;
    }

    pub(in crate::engine) fn discard_id(&mut self, id: &str, now: u64) {
        self.settle(id, Phase::Discarded, vec![], now);
    }

    pub fn discard(&mut self, account: &str, key: &str, now: u64) -> Option<String> {
        let id = self
            .entries
            .values()
            .find(|e| e.account == account && e.status.key == key && e.event.is_some())?
            .status
            .id
            .clone();
        self.settle(&id, Phase::Discarded, vec![], now);
        Some(id)
    }
}
