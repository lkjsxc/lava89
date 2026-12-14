//! Membership and held slots only. Projection, time edges, source exhaustion
//! and dispatch are decided separately on every render.
use super::PrivateLists;
use crate::store::{
    SelectionCursor, Store,
    compact::{CompactEvent, Id, decode_id},
};
use lava89_protocol::NostrFilter;

pub(super) struct Proof {
    cursor: SelectionCursor,
    source_revision: u64,
    enabled: bool,
    scope: Option<Scope>,
}

// Per view, at most 1024 local authors and 1024 external IDs. A larger
// graph or wrapper population still uses compact selection, without reuse.
const KEYS: usize = 1024;
pub(super) struct Scope {
    authors: Option<Vec<Id>>,
    external: Vec<Id>,
    notes: bool,
    since: Option<u64>,
    until: Option<u64>,
}

impl Scope {
    pub(super) fn new(f: &NostrFilter, anchor: Option<&str>) -> Option<Self> {
        let authors = if let Some(authors) = &f.authors {
            if authors.len() > KEYS {
                return None;
            }
            let mut keys = authors
                .iter()
                .map(|a| decode_id(a))
                .collect::<Option<Vec<_>>>()?;
            keys.sort_unstable();
            Some(keys)
        } else {
            None
        };
        Some(Self {
            authors,
            // holds_anchor also consults arrivals outside the feed and horizon.
            external: anchor.and_then(decode_id).into_iter().collect(),
            notes: f.kinds.as_ref().is_none_or(|k| k.contains(&1)),
            since: f.since,
            until: f.until,
        })
    }

    pub(super) fn watch(mut self, id: &str) -> Option<Self> {
        if self.external.len() >= KEYS {
            return None;
        }
        self.external.push(decode_id(id)?);
        Some(self)
    }

    fn affects(&self, e: &CompactEvent) -> bool {
        // The store journal certifies only kind 0/1 additions. Replies and
        // quotes change row projection, but cannot place an ordinary note.
        self.external.binary_search(e.id()).is_ok()
            || match e.kind {
                0 => false,
                1 => {
                    self.notes
                        && self.since.is_none_or(|t| e.order.0 >= t)
                        && self.until.is_none_or(|t| e.order.0 <= t)
                        && self
                            .authors
                            .as_ref()
                            .is_none_or(|a| a.binary_search(e.pubkey()).is_ok())
                }
                _ => true,
            }
    }
}

impl Proof {
    pub(super) fn new(
        store: &Store,
        enabled: bool,
        private: &PrivateLists,
        mut scope: Option<Scope>,
    ) -> Self {
        let cursor = store.selection_cursor();
        if !private.is_empty() {
            scope = None;
            cursor.invalidate();
        }
        if let Some(s) = &mut scope {
            s.external.sort_unstable();
        }
        Self {
            cursor,
            source_revision: store.source_revision,
            enabled,
            scope,
        }
    }
    pub(super) fn invalidate(&self) {
        self.cursor.invalidate();
    }
    pub(super) fn valid(
        &self,
        store: &Store,
        enabled: bool,
        private: &PrivateLists,
        render: bool,
    ) -> bool {
        if self.enabled != enabled || !private.is_empty() {
            return false;
        }
        if let Some(scope) = &self.scope {
            return store.selection_unchanged(&self.cursor, |e| scope.affects(e));
        }
        // Uncertified views can only share a plan at the same revision.
        !render
            && self.source_revision == store.source_revision
            && store.selection_unchanged(&self.cursor, |_| true)
    }
}
