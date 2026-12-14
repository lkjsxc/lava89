//! Share the bounded outbox identity with both retention passes, even with no view.
use super::*;
const RECENT_MS: u64 = 10 * 60_000;

impl NoteOutbox {
    pub fn pending_ids(&self, account: &str) -> Vec<String> {
        self.entries
            .values()
            .filter(|e| e.account == account && e.event.is_some())
            .map(|e| e.status.id.clone())
            .collect()
    }

    pub(in crate::engine) fn holds(&self, now: u64) -> impl Iterator<Item = &String> {
        // Pending bodies have their own 12 MiB budget. Charge old status-only
        // receipts the maximum individual frame size until they age out.
        let mut recent = self
            .entries
            .values()
            .filter(|e| {
                !e.status.suppress_recovery
                    && e.status.accepted()
                    && now.saturating_sub(e.changed) < RECENT_MS
            })
            .collect::<Vec<_>>();
        recent.sort_unstable_by_key(|e| std::cmp::Reverse(e.changed));
        let mut room = MAX_BYTES;
        self.entries
            .values()
            .filter(|e| e.event.is_some())
            .map(|e| &e.status.id)
            .chain(recent.into_iter().take(MAX_SETTLED).filter_map(move |e| {
                let charge = if e.bytes == 0 { 1024 * 1024 } else { e.bytes };
                room = room.checked_sub(charge)?;
                Some(&e.status.id)
            }))
    }
    pub(in crate::engine) fn contains_id(&self, id: &str) -> bool {
        self.entries.contains_key(id)
    }
    pub(in crate::engine) fn invalidate_body(&mut self, id: &str, now: u64) {
        self.settle(id, Phase::Discarded, vec![], now);
    }
    pub(in crate::engine) fn committed_body(&self, id: &str) -> Option<&NostrEvent> {
        let e = self.entries.get(id)?;
        if e.status.suppress_recovery {
            return None;
        }
        e.accepting.as_ref().or(e.refused_event.as_ref())
    }
}

impl Entry {
    fn suppress(&mut self) {
        self.status.suppress_recovery = true;
        self.refused_event = None;
    }
    // Carry the tombstone through both possible winners. Acceptance can
    // change the receipt, never the right to recover or retry this body.
    pub(super) fn preserve_discard(&mut self, prior: &mut Self, settled: &mut Vec<Status>) -> bool {
        if !self.status.discarded() && !prior.status.discarded() {
            return false;
        }
        prior.suppress();
        self.suppress();
        if self.event.is_some() {
            settled.push(prior.status.clone());
            return true;
        }
        if !prior.status.accepted() || self.status.accepted() {
            settled.push(self.status.clone());
        }
        false
    }
}

impl Status {
    pub(in crate::engine) fn discarded(&self) -> bool {
        self.suppress_recovery || self.phase == Phase::Discarded
    }
}

impl NoteOutbox {
    pub(in crate::engine) fn observe_discard(&mut self, status: &Status) -> bool {
        let Some(entry) = self.entries.get_mut(&status.id) else {
            return status.discarded();
        };
        if entry.status.discarded() || status.discarded() {
            entry.suppress();
            return true;
        }
        false
    }
}
