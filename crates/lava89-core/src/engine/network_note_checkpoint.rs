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
}

impl NoteOutbox {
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

    pub(in crate::engine) fn reconcile(&mut self, status: Status, now: u64) -> bool {
        if !self.pending(&status.id) {
            return false;
        }
        let id = status.id.clone();
        self.settle(&id, status.phase, status.deliveries, now);
        true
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
                || e.event.as_ref().is_some_and(|event| {
                    event.id != *id
                        || event.pubkey != account
                        || !crate::kinds::durable_composer(event.kind)
                        || !self.admit(event)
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
        valid
    }
}

fn decode(raw: &str) -> Option<Vec<Entry>> {
    if raw.len() > MAX_BYTES + 8 * 1024 * 1024 {
        return None;
    }
    let entries: Vec<Entry> = serde_json::from_str(raw).ok()?;
    (entries.len() <= MAX_PENDING + MAX_SETTLED).then_some(entries)
}

fn prune(entries: &mut BTreeMap<String, Entry>, committed: impl Fn(&Entry) -> bool) {
    let mut finished: Vec<_> = entries
        .values()
        .filter(|e| e.event.is_none() && committed(e))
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
    for e in decode(updates)? {
        if e.event.is_some()
            && let Some(current) = entries.get(&e.status.id).filter(|row| {
                row.event.is_none()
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
    if entries.values().filter(|e| e.event.is_some()).count() > MAX_PENDING {
        return None;
    }
    let raw = serde_json::to_string(&entries.into_values().collect::<Vec<_>>()).ok()?;
    (raw.len() <= MAX_BYTES + 8 * 1024 * 1024).then_some(Merge { raw, settled })
}

#[cfg(test)]
mod tests {
    use super::super::tests::{KEY, RELAY, note, route};
    use super::*;

    #[test]
    fn first_note_checkpoint_starts_the_delivery_budget() -> Result<(), &'static str> {
        let mut network = Network::default();
        network.note_outbox.enabled = true;
        let event = note()?;
        let routes = vec![route(RELAY)];
        network
            .note_outbox
            .stage(&event, Some(KEY.into()), &routes, 0);
        network.stage_publication(
            "post".into(),
            event.clone(),
            routes,
            0,
            event.pubkey.clone(),
        );
        network.tick(1);
        network.connected(RELAY, 2);
        let delayed = 65_000;
        network.tick(delayed);
        let effects = network.drain_effects();
        assert!(!effects.iter().any(|effect| matches!(
            effect, Effect::Send(_, frame) if frame.contains(&event.id)
        )));
        assert!(
            !network
                .drain_output()
                .iter()
                .any(|o| matches!(o, Output::PublishSigned { .. } | Output::Result { .. }))
        );
        let checkpoint = network.note_outbox.snapshot().ok_or("missing checkpoint")?;
        network.commit_note_checkpoint(checkpoint.revision, delayed + 1);
        assert!(network.drain_output().iter().any(|o| matches!(
            o,
            Output::PublishSigned { req, id } if req == "post" && id == &event.id
        )));
        network.connected(RELAY, delayed + 2);
        network.tick(delayed + 3);
        assert!(network.drain_effects().iter().any(|effect| matches!(
            effect, Effect::Send(_, frame) if frame.contains(&event.id)
        )));
        Ok(())
    }
}
