//! Whole-tree writes retain edit order through debounce, hidden flush and retry.
use super::Revision;

#[derive(serde::Deserialize)]
pub struct JobRequest {
    pub req: String,
    pub account: String,
    pub operation: super::Request,
}

#[derive(serde::Deserialize)]
pub struct Persisted {
    pub req: String,
    pub id: String,
    pub saved: bool,
}

#[derive(serde::Serialize)]
pub struct Proposal {
    pub req: String,
    pub at: u64,
    pub id: String,
}
impl super::Ledger {
    pub fn current(&mut self, account: &str, tag: &str, candidate: &Revision) -> bool {
        self.entry(account, tag)
            .and_then(|e| e.latest.as_ref())
            .is_some_and(|(latest, _)| latest == candidate)
    }

    // Keep the original edit time until an observed or possibly sent signed
    // revision requires a higher floor. Gestures never increment wall time.
    pub fn ordered_timestamp(
        &mut self,
        account: &str,
        tag: &str,
        intent: Option<u64>,
        after: Option<&Revision>,
        now: u64,
    ) -> u64 {
        self.timestamp(
            account,
            tag,
            intent_timestamp(intent, after, now).unwrap_or(now),
        )
    }
}

pub fn intent_timestamp(intent: Option<u64>, after: Option<&Revision>, now: u64) -> Option<u64> {
    intent.map(|at| {
        at.min(now)
            .max(after.map_or(0, |base| base.at.saturating_add(1)))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delayed_publication_keeps_edit_order() {
        assert_eq!(intent_timestamp(Some(20), None, 100), Some(20));
        assert_eq!(intent_timestamp(Some(40), None, 80), Some(40));
        assert_eq!(intent_timestamp(None, None, 100), None);
    }

    #[test]
    fn observed_floor_and_clock_bound() {
        let floor = Revision {
            at: 50,
            id: "floor".into(),
        };
        assert_eq!(intent_timestamp(Some(20), Some(&floor), 100), Some(51));
        assert_eq!(intent_timestamp(Some(500), Some(&floor), 100), Some(100));
    }
}
