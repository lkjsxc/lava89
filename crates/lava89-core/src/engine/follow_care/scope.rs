//! A finished read releases all relay and verification work. Its owner keeps
//! a revocable right to display the result until close or scope loss.
use super::*;
use crate::store::compact::decode_id;
use sha2::{Digest, Sha256};

impl Engine {
    pub(super) fn care_muted(&self, account: &str) -> HashSet<Id> {
        let (public, hidden) = self.store.reader_mute_tags(account, &self.private_lists);
        public
            .iter()
            .chain(&hidden)
            .filter(|t| t.first().is_some_and(|k| k == "p"))
            .filter_map(|t| decode_id(t.get(1)?))
            .collect()
    }

    pub(super) fn care_policy(&self, account: &str) -> [u8; 32] {
        // Never export private policy or its digest. Connectivity changes are
        // per-attempt failures, but a newly private relay must disappear.
        let mut hash = Sha256::new();
        // Bind the signed mute list without materializing it on every pump.
        // Private tags and pending reader edits can change independently.
        let id = self
            .store
            .replaceable_lease(account, 10000)
            .map(|e| e.id_hex());
        let hidden = id.as_ref().and_then(|id| self.private_lists.get(id));
        let _ = serde_json::to_writer(&mut hash, &(id, hidden, &self.network.configured_reads));
        for edit in self.store.reader_mute_edits(account) {
            let fields = (edit.member(), edit.on, edit.visibility.map(|v| v as u8));
            let _ = serde_json::to_writer(&mut hash, &fields);
        }
        for (url, read) in &self.network.configured_reads {
            hash.update([u8::from(*read && self.network.care_public(url))]);
        }
        hash.update([u8::from(self.network.optimizer.save_data)]);
        hash.finalize().into()
    }

    pub(super) fn retain_scope(
        &mut self,
        owner: &Owner,
        policy: [u8; 32],
        base: Option<Stamp>,
        outside: Vec<String>,
    ) {
        if let Some(port) = self.care.ports.get_mut(&owner.client) {
            port.scope = Some(Scope {
                policy: Some(policy),
                control: owner.state(Update::Revoked),
                base,
                outside,
                fences: vec![],
            });
        }
    }

    /// Run before draining effects, even with no probe deadline. One policy
    /// check covers all attached ports. Revocations are consumed exactly once.
    pub fn poll_follow_care(&mut self, now: u64) -> Vec<(u64, Vec<Output>)> {
        let mut out = vec![];
        if !self.care.ports.values().any(|port| port.scope.is_some()) {
            return out;
        }
        let policy = self
            .care
            .account
            .as_ref()
            .map(|(key, _)| self.care_policy(key));
        let account = self
            .care
            .account
            .as_ref()
            .map_or("", |(key, _)| key.as_str());
        for (&client, port) in &mut self.care.ports {
            let Some(scope) = &port.scope else { continue };
            // A compared base that is since deleted or expired cannot stay a
            // comparison, during the probe or after it finished.
            let base_valid = scope
                .base
                .as_ref()
                .is_none_or(|b| b.allowed(&self.store, account, now / 1000));
            if !port.hidden
                && !self.network.optimizer.hidden
                && scope.policy.is_some()
                && scope.policy == policy
                && base_valid
                && scope
                    .outside
                    .iter()
                    .all(|url| self.network.care_outside(url))
            {
                continue;
            }
            if let Some(scope) = port.scope.take() {
                out.push((client, vec![Output::FollowCareState(scope.control)]));
            }
        }
        if let Some(probe) = &self.network.care {
            let client = probe.owner.client;
            if self
                .care
                .ports
                .get(&client)
                .and_then(|p| p.scope.as_ref())
                .is_none()
            {
                self.release_care();
            } else {
                out.extend(self.poll_probe(now));
            }
        }
        out
    }
}
