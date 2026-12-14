//! Whole-tree writes retain edit order through debounce, hidden flush and retry.
use super::{BTreeMap, NostrEvent, Revision};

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
    // Verified evidence can raise the signing floor even on an incomplete
    // stream. Only a completed stream can supply content for decryption.
    pub fn read_records(
        &mut self,
        account: &str,
        answers: impl IntoIterator<Item = (bool, BTreeMap<String, NostrEvent>)>,
    ) -> Result<BTreeMap<String, NostrEvent>, &'static str> {
        completed_records(answers.into_iter().inspect(|(_, rows)| {
            for (tag, event) in rows {
                self.observe(account, tag, Revision::from(event), None);
            }
        }))
    }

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

/// Merge per-route winners already verified by newest(). An incomplete
/// route can disprove a stale answer but cannot supply a replacement.
pub fn completed_records(
    answers: impl IntoIterator<Item = (bool, BTreeMap<String, NostrEvent>)>,
) -> Result<BTreeMap<String, NostrEvent>, &'static str> {
    let mut winners = BTreeMap::<String, NostrEvent>::new();
    let mut partial = Vec::new();
    let mut complete = false;
    for (done, rows) in answers {
        if !done {
            partial.extend(rows);
            continue;
        }
        complete = true;
        for (tag, event) in rows {
            if winners.get(&tag).is_none_or(|old| {
                super::later(event.created_at, &event.id, old.created_at, &old.id)
            }) {
                winners.insert(tag, event);
            }
        }
    }
    if !complete
        || partial.iter().any(|(tag, event)| {
            winners.get(tag).is_none_or(|old| {
                super::later(event.created_at, &event.id, old.created_at, &old.id)
            })
        })
    {
        return Err("offline");
    }
    Ok(winners)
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
