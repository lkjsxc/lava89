//! Bounded retries for missing accepted rows and deferred pending bodies.
use std::collections::BTreeMap;
#[derive(Default)]
pub struct NoteHydration {
    // Only currently missing accepted IDs, at most the 64 settled holds.
    scans: BTreeMap<String, (usize, u64)>,
    stamp: u64,
    retry_pending: u64,
}
impl NoteHydration {
    pub fn pending_due(&mut self, now: u64) -> bool {
        if self.retry_pending > now {
            return false;
        }
        self.retry_pending = now.saturating_add(5_000);
        true
    }
    pub fn due(&mut self, mut missing: Vec<String>, stamp: u64, now: u64) -> Vec<String> {
        if self.stamp != stamp {
            self.scans.clear();
            self.stamp = stamp;
        }
        self.scans.retain(|id, _| missing.contains(id));
        missing.retain(|id| self.scans.get(id).is_none_or(|(_, at)| now >= *at));
        missing
    }
    pub fn missed(&mut self, id: String, now: u64) {
        const BACKOFF: [u64; 4] = [2_000, 5_000, 15_000, 60_000];
        if self.scans.len() >= 64 && !self.scans.contains_key(&id) {
            return;
        }
        let (index, at) = self.scans.entry(id).or_default();
        *at = now.saturating_add(BACKOFF[*index]);
        *index = (*index + 1).min(BACKOFF.len() - 1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn residency_tests_retry_late_cache_rows_until_grace_expires() {
        let mut hydration = NoteHydration::default();
        let id = || vec![String::from("id")];
        assert_eq!(hydration.due(id(), 1, 100), id());
        hydration.missed("id".into(), 100);
        assert!(hydration.due(id(), 1, 2_099).is_empty());
        assert_eq!(hydration.due(id(), 1, 2_100), id());
        hydration.missed("id".into(), 2_100);
        assert!(hydration.due(id(), 1, 4_100).is_empty());
        assert_eq!(hydration.due(id(), 2, 4_101), id());
        hydration.missed("id".into(), 4_101);
        assert!(hydration.due(Vec::new(), 2, 4_102).is_empty());
        assert!(hydration.scans.is_empty());
        assert!(hydration.pending_due(0));
        assert!(!hydration.pending_due(1));
        assert!(hydration.pending_due(5_000));
    }
}
