//! Exact revisions have a small, separate, non-catalog retention window.
use super::*;
use crate::napplet::Manifest;
use lava89_nips::address::Coordinate;

const HISTORY: usize = 32;
const BYTES: usize = 512 * 1024;

fn address(m: &Manifest) -> Option<String> {
    (m.kind != 5129).then(|| format!("{}:{}:{}", m.kind, m.author, m.identifier))
}

impl Store {
    /// Reactions to this note, excluding ancestor and quote references.
    pub fn reactions(&self, id: &str) -> Vec<Event> {
        self.napplet_reactions(id).unwrap_or_else(|| {
            self.referencing(id)
                .into_iter()
                .filter(|e| {
                    crate::kinds::policy(e.kind).act == Some(crate::kinds::ActKind::Reaction)
                        && super::query::is_action_target(e, id)
                })
                .collect()
        })
    }

    pub(super) fn archive_napplet(&mut self, id: &str) {
        if let Some(lease) = self.lease(id) {
            self.remember_napplet(lease);
        }
    }
    pub(super) fn remember_napplet(&mut self, lease: Lease) {
        if !matches!(lease.kind, 15129 | 35129)
            || lease.wire_bytes > BYTES
            || Manifest::from_verified(&lease.materialize()).is_err()
            || self
                .napplet_history
                .iter()
                .any(|old| old.id() == lease.id())
        {
            return;
        }
        self.napplet_history.push_back(lease);
        while self.napplet_history.len() > HISTORY
            || self
                .napplet_history
                .iter()
                .map(|e| e.wire_bytes)
                .sum::<usize>()
                > BYTES
        {
            self.napplet_history.pop_front();
        }
        self.revision += 1;
    }

    fn valid_historical_napplet(&self, lease: &Lease) -> bool {
        if lease.expires_at.is_some_and(|at| at <= self.now_seconds) {
            return false;
        }
        let event = lease.materialize();
        !self.was_deleted(&event.id, &event.pubkey) && !self.address_was_deleted(&event)
    }

    pub(super) fn expire_napplet_history(&mut self) {
        let before = self.napplet_history.len();
        self.napplet_history
            .retain(|lease| lease.expires_at.is_none_or(|at| at > self.now_seconds));
        if self.napplet_history.len() != before {
            self.revision += 1;
        }
    }

    pub(super) fn prune_napplet_history(&mut self) {
        let before = self.napplet_history.len();
        let mut entries = std::mem::take(&mut self.napplet_history);
        entries.retain(|lease| self.valid_historical_napplet(lease));
        self.napplet_history = entries;
        if self.napplet_history.len() != before {
            self.revision += 1;
        }
    }

    pub(super) fn historical_napplet(&self, id: &str) -> Option<Event> {
        let id = decode_id(id)?;
        self.napplet_history
            .iter()
            .find(|lease| lease.id() == &id && self.valid_historical_napplet(lease))
            .map(|lease| lease.materialize())
    }

    /// Verified address-scoped kind 7 reactions, including earlier known revisions.
    pub(super) fn napplet_reactions(&self, id: &str) -> Option<Vec<Event>> {
        if self
            .lease(id)
            .is_some_and(|event| !crate::napplet::MANIFEST_KINDS.contains(&event.kind))
        {
            return None;
        }
        let event = self.get(id)?;
        if !crate::napplet::MANIFEST_KINDS.contains(&event.kind) {
            return None;
        }
        let manifest = Manifest::from_verified(&event).ok()?;
        let coordinate = address(&manifest);
        let mut candidates = self.referencing(id);
        if let Some(key) = &coordinate {
            if let Ok(a) = Coordinate::parse(key)
                && let Some(current) = self.addressed(&a)
                && current.id != id
            {
                candidates.extend(self.referencing(&current.id));
            }
            for old in &self.napplet_history {
                let old = old.materialize();
                if old.id != id
                    && Manifest::from_verified(&old)
                        .ok()
                        .and_then(|m| address(&m))
                        .as_ref()
                        == Some(key)
                {
                    candidates.extend(self.referencing(&old.id));
                }
            }
            candidates.extend(
                self.by_comment_address
                    .get(key)
                    .into_iter()
                    .flatten()
                    .map(|e| e.materialize()),
            );
        }
        let mut seen = HashSet::new();
        candidates.retain(|e| {
            if e.kind != 7 || !seen.insert(e.id.clone()) {
                return false;
            }
            let last = |name: &str| {
                e.tags
                    .iter()
                    .rev()
                    .find(|tag| tag.first().is_some_and(|key| key == name))
                    .and_then(|tag| tag.get(1))
                    .map(String::as_str)
            };
            if last("k").is_some_and(|kind| kind.parse::<u64>().ok() != Some(manifest.kind)) {
                return false;
            }
            let exact = last("e").filter(|id| lava89_protocol::is_event_id(id));
            let known = exact.and_then(|id| self.get(id));
            if let Some(key) = last("a") {
                return coordinate.as_deref() == Some(key)
                    && known.is_none_or(|target| {
                        Manifest::from_verified(&target)
                            .ok()
                            .and_then(|m| address(&m))
                            .as_deref()
                            == Some(key)
                    });
            }
            if coordinate.is_none() {
                return exact == Some(id);
            }
            known
                .and_then(|target| Manifest::from_verified(&target).ok())
                .and_then(|m| address(&m))
                == coordinate
        });
        Some(candidates)
    }
}
