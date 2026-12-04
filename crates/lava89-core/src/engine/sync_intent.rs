//! Whole-tree writes retain edit order through debounce, hidden flush and retry.
use super::Revision;

/// An ordered edit may advance its own observed floor, not a newer revision
/// known only to another page. Keep wall-clock seconds bounded at the Worker.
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
