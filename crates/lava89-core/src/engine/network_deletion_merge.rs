//! Fold answered deletion buckets back into one watch per relay.
//!
//! Each arrival adds a small author-bound deletion bucket (family 8) so the
//! visible window's watch is never rebuilt mid-read. Left alone they pile up
//! (one per arrival) and, once a relay's slots are full, take turns for good:
//! a REQ/CLOSE pair every few seconds while nothing changes. Once two or more
//! have answered, they become one bucket that resumes from the oldest of their
//! resume points, so it asks only what none of them could have seen.
use super::profiles::{held_half, keys};
use super::*;

const MERGED_TARGETS: usize = 120;

impl Network {
    pub(super) fn merge_settled_deletions(
        &mut self,
        relay: &str,
        items: &mut BTreeMap<String, BTreeSet<String>>,
        authors: &BTreeSet<String>,
        wanted: &BTreeSet<String>,
        desired: &mut Desired,
    ) {
        let mut since = u64::MAX;
        let mut targets = BTreeSet::new();
        let mut settled = 0;
        for r in self.requests.values().filter(|r| {
            r.relay == relay
                && r.asked
                && !r.list_watch
                && profiles::family(&r.page_filter, &r.members) == Some(8)
                && held_half(&r.page_filter, 8, wanted)
        }) {
            // Every bucket must have answered; a fresh one keeps its own first read.
            let Some(at) = r.resume_since() else {
                return;
            };
            since = since.min(at);
            targets.extend(
                keys(&r.page_filter, 8)
                    .into_iter()
                    .filter(|k| wanted.contains(k)),
            );
            settled += 1;
        }
        if settled < 2 || targets.len() > MERGED_TARGETS {
            return;
        }
        let mut members = BTreeSet::new();
        for target in &targets {
            if let Some(owners) = items.remove(target) {
                members.extend(owners);
            }
        }
        let mut filter = NostrFilter {
            kinds: Some(vec![5]),
            authors: Some(authors.iter().cloned().collect()),
            limit: Some(200),
            ..Default::default()
        };
        filter
            .tags
            .insert("e".into(), targets.into_iter().collect());
        let key = (relay.to_owned(), filter_to_value(&filter).to_string());
        self.merge_since.insert(key.clone(), since);
        desired
            .entry(key)
            .or_insert((filter, BTreeSet::new()))
            .1
            .extend(members);
    }
}
