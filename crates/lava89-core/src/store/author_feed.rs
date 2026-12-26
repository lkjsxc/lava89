//! Merge author indexes without walking unrelated events in the global timeline.
use super::{Lease, OrderedEvent, Query, Store, compact::CompactEvent, decode_id};
use std::collections::{BinaryHeap, HashSet, btree_set};
use std::iter::Rev;
struct Merged<'a> {
    sources: Vec<Rev<btree_set::Iter<'a, OrderedEvent>>>,
    heap: BinaryHeap<(&'a OrderedEvent, usize)>,
}
impl<'a> Iterator for Merged<'a> {
    type Item = &'a OrderedEvent;
    fn next(&mut self) -> Option<Self::Item> {
        let (key, index) = self.heap.pop()?;
        if let Some(next) = self.sources[index].next() {
            self.heap.push((next, index));
        }
        Some(key)
    }
}
impl Store {
    /// Same coarse limit and descending (time, binary ID) order as the decoded feed.
    pub(crate) fn feed_candidates_since<'a>(
        &'a self,
        query: &'a Query,
        since: Option<u64>,
    ) -> impl Iterator<Item = &'a CompactEvent> + 'a {
        self.feed_leases_since(query, since).map(AsRef::as_ref)
    }

    /// Keep selected compact payloads alive for the duration of a projection.
    pub(crate) fn feed_leases_since<'a>(
        &'a self,
        query: &'a Query,
        since: Option<u64>,
    ) -> impl Iterator<Item = &'a Lease> + 'a {
        let source: Box<dyn Iterator<Item = &OrderedEvent>> = match &query.mention {
            Some(pubkey) => match decode_id(pubkey).and_then(|key| self.by_tag_p.get(&key)) {
                Some(set) => Box::new(set.iter().rev()),
                None => Box::new(std::iter::empty()),
            },
            None => match &query.authors {
                Some(authors) => Box::new(self.author_feed(authors)),
                _ => Box::new(self.by_time.iter().rev()),
            },
        };
        let authors = query.authors.as_ref().map(|values| {
            values
                .iter()
                .filter_map(|key| decode_id(key))
                .collect::<HashSet<_>>()
        });
        let excluded = query.exclude_author.as_deref().and_then(decode_id);
        source
            .map(|key| &key.0)
            .take_while(move |event| since.is_none_or(|since| event.order.0 >= since))
            .filter(|event| query.until.is_none_or(|until| event.order.0 <= until))
            .filter(|event| query.kinds.is_empty() || query.kinds.contains(&event.kind))
            .filter(move |event| {
                authors
                    .as_ref()
                    .is_none_or(|authors| authors.contains(event.pubkey()))
            })
            .filter(move |event| excluded.as_ref() != Some(event.pubkey()))
            .filter(|event| query.tag.as_ref().is_none_or(|(n, v)| event.tagged(n, v)))
            .take(query.limit)
    }

    /// Inspect only recent index entries and their relay provenance. No event body is decoded.
    pub(crate) fn recent_author_relays(
        &self,
        author: &str,
        kinds: &[u64],
        now_secs: u64,
    ) -> HashSet<String> {
        let since = now_secs.saturating_sub(7 * 86_400);
        decode_id(author)
            .and_then(|author| self.by_author.get(&author))
            .into_iter()
            .flat_map(|events| events.iter().rev().take(32))
            .take_while(|event| event.0.order.0 >= since)
            .filter(|event| event.0.order.0 <= now_secs && kinds.contains(&event.0.kind))
            .take(8)
            .filter_map(|event| self.seen_on.get(event.0.id()))
            .flatten()
            .map(|relay| relay.text().into_owned())
            .collect()
    }

    pub(super) fn author_feed<'a>(
        &'a self,
        authors: &HashSet<String>,
    ) -> impl Iterator<Item = &'a OrderedEvent> + 'a {
        let mut sources: Vec<_> = authors
            .iter()
            .filter_map(|a| decode_id(a))
            .filter_map(|a| self.by_author.get(&a))
            .map(|set| set.iter().rev())
            .collect();
        let heap = sources
            .iter_mut()
            .enumerate()
            .filter_map(|(i, s)| s.next().map(|key| (key, i)))
            .collect();
        Merged { sources, heap }
    }
}
