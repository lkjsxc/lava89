//! What open requests say about one kind of author record, gathered once for many authors.
use super::super::{Network, Request};
use crate::store::Store;
use std::collections::HashMap;

impl Network {
    /// The same answer as `metadata_fresh` for many authors of one kind: one pass over the
    /// open requests instead of one per author (a plan asks for hundreds of authors).
    pub(in crate::engine) fn metadata_freshness(
        &self,
        kind: u64,
        now: u64,
    ) -> MetadataFreshness<'_> {
        let mut reads: HashMap<&str, MetadataReads> = HashMap::new();
        for r in self.requests.values().filter(|r| metadata_request(r, kind)) {
            for author in r.filter.authors.iter().flatten() {
                reads.entry(author.as_str()).or_default().add(r, now);
            }
        }
        MetadataFreshness {
            network: self,
            kind,
            now,
            reads,
        }
    }
}

/// Requests that read `kind` records by author, outside account discovery.
pub(super) fn metadata_request(r: &Request, kind: u64) -> bool {
    !r.members.contains("~account-discovery")
        && r.filter.kinds.as_deref() == Some(&[kind])
        && (kind != 3 || r.filter.tags.is_empty())
}

#[derive(Clone, Copy, Default)]
pub(super) struct MetadataReads {
    pub(super) unsettled: bool,
    pub(super) recently_answered: bool,
}
impl MetadataReads {
    pub(super) fn add(&mut self, r: &Request, now: u64) {
        self.unsettled |= !r.complete && !r.eose;
        self.recently_answered |=
            r.asked && (r.complete || r.eose) && now.saturating_sub(r.last_rx) < 30_000;
    }
}

pub(in crate::engine) struct MetadataFreshness<'a> {
    network: &'a Network,
    kind: u64,
    now: u64,
    reads: HashMap<&'a str, MetadataReads>,
}
impl MetadataFreshness<'_> {
    pub(in crate::engine) fn fresh(&self, store: &Store, author: &str) -> bool {
        let reads = self.reads.get(author).copied().unwrap_or_default();
        self.network
            .fresh_with(store, author, self.kind, self.now, reads)
    }
}
