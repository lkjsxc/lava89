//! Fixed-size lifetime counters for Worker spans; no event, URL or account data.
//! Durations are elapsed span time, not CPU time. Async spans can include
//! waiting and overlap; compare per-phase deltas, never sum as CPU utilization.
const LABELS: [&str; 11] = [
    "ingest",
    "verify",
    "plan",
    "render",
    "timeline",
    "output",
    "cache",
    "idb",
    "sync",
    "boot",
    "keyOperation",
];

#[derive(Clone, Copy, Default)]
struct Count {
    calls: u64,
    elapsed_ms: f64,
}

#[derive(Default)]
pub(crate) struct Counters {
    counts: [Count; LABELS.len()],
}

impl Counters {
    pub(crate) fn record(&mut self, phase: usize, elapsed_ms: f64) {
        if let Some(count) = self.counts.get_mut(phase) {
            count.calls = count.calls.saturating_add(1);
            if elapsed_ms.is_finite() && elapsed_ms > 0.0 {
                count.elapsed_ms += elapsed_ms;
            }
        }
    }

    pub(crate) fn snapshot(&self) -> serde_json::Value {
        let phases = LABELS
            .into_iter()
            .zip(self.counts)
            .map(|(label, count)| {
                (
                    label.to_owned(),
                    serde_json::json!({
                        "calls": count.calls,
                        "elapsedMs": count.elapsed_ms,
                    }),
                )
            })
            .collect::<serde_json::Map<_, _>>();
        serde_json::json!({"version": 1, "phases": phases})
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshots_are_fixed_size_cumulative_and_handle_clock_precision() {
        let mut work = Counters::default();
        work.record(0, 0.0);
        work.record(0, 2.5);
        work.record(0, f64::NAN);
        work.record(2, 10.0);
        work.record(usize::MAX, 1.0);
        let first = work.snapshot();
        assert_eq!(
            first["phases"]
                .as_object()
                .map(|object| object.len())
                .unwrap_or_default(),
            LABELS.len()
        );
        assert_eq!(first["phases"]["ingest"]["calls"], 3);
        assert_eq!(first["phases"]["ingest"]["elapsedMs"], 2.5);
        assert_eq!(first["phases"]["plan"]["elapsedMs"], 10.0);
        work.record(0, 1.5);
        assert_eq!(work.snapshot()["phases"]["ingest"]["elapsedMs"], 4.0);
    }
}
