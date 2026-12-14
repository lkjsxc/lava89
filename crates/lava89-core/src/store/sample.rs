//! Read an exact key at a time. No lease across turns, payload clone or access promotion.
use super::{
    Store,
    compact::{CompactEvent, Id, OrderKey},
};
use std::ops::Bound::{Excluded, Included};

impl Store {
    pub(crate) fn sample_next(
        &self,
        since: u64,
        until: u64,
        before: Option<OrderKey>,
    ) -> Option<&CompactEvent> {
        let end = before.map_or(Included((until, [255; 32])), Excluded);
        self.by_time
            .range::<OrderKey, _>((Included((since, [0; 32])), end))
            .next_back()
            .map(|k| k.0.as_ref())
    }

    pub(crate) fn sample_sources(&self, id: &Id, reads: &[String]) -> u64 {
        self.seen_on
            .get(id)
            .into_iter()
            .flatten()
            .filter_map(|atom| {
                let url = atom.as_str()?;
                reads.binary_search_by(|read| read.as_str().cmp(url)).ok()
            })
            .fold(0, |mask, i| mask | (1u64 << i))
    }

    /// Only retained public notes/acts: insertion checked NIP-40 and signed
    /// author-bound deletions remove held targets synchronously. Context
    /// evidence may also change independently of the ordinary tombstones.
    pub(crate) fn sample_visible(&self, id: &str, author: &str) -> bool {
        !self.verified_deleted(id)
            && !self.context_deleted.contains(&(id.into(), author.into()))
            && self.expired_author(id) != Some(author)
    }
}
