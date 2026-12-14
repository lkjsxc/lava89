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
                e.status.accepted()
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
}
