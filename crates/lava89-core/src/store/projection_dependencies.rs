//! A bounded proof of unchanged native-row inputs across store revisions.
//! Unknown revisions, removals and local edits fail closed. Event and author
//! identities share a namespace: an alias can cause a miss, never a false hit.
use super::{Id, Lease, Store, decode_id};
use std::{
    cell::{Cell, RefCell},
    collections::{HashSet, VecDeque},
};

const READ_KEYS: usize = 2048;
const CHANGE_KEYS: usize = 64;
const CHANGES: usize = 128;

pub(crate) struct Dependencies {
    revision: u64,
    barrier: u64,
    keys: HashSet<Id>,
}

#[derive(Default)]
pub(super) struct Changes {
    barrier: u64,
    // Stores that never project a feed have no journal or captured reads.
    enabled: Cell<bool>,
    capturing: Cell<bool>,
    // At most CHANGES append revisions, each with at most CHANGE_KEYS identities.
    journal: VecDeque<(u64, Vec<Id>)>,
    // Active only during one synchronous projection; None means overflow.
    reads: RefCell<Option<HashSet<Id>>>,
}

impl Changes {
    pub(super) fn read(&self, id: Id) {
        if !self.capturing.get() {
            return;
        }
        let mut reads = self.reads.borrow_mut();
        if let Some(keys) = reads.as_mut() {
            keys.insert(id);
            if keys.len() > READ_KEYS {
                *reads = None;
            }
        }
    }

    pub(super) fn barrier(&mut self) {
        self.barrier = self.barrier.wrapping_add(1);
        self.journal.clear();
    }

    pub(super) fn inserted(&mut self, event: &Lease, revision: u64) {
        if !self.enabled.get() {
            return;
        }
        // These two kinds only add an event and its e/q reverse edges; kind 0
        // additionally changes the author's profile. Other kinds may change
        // policy, address or comment indexes and are deliberately not certified.
        if !matches!(event.kind, 0 | 1) {
            self.barrier();
            return;
        }
        let mut keys = vec![*event.id()];
        if event.kind == 0 {
            keys.push(*event.pubkey());
        }
        for id in event.tag_ids("e").chain(event.tag_ids("q")) {
            if !keys.contains(id) {
                keys.push(*id);
                if keys.len() > CHANGE_KEYS {
                    self.barrier();
                    return;
                }
            }
        }
        if self.journal.len() == CHANGES {
            self.journal.pop_front();
        }
        self.journal.push_back((revision, keys));
    }

    fn unchanged(&self, revision: u64, old: &mut Dependencies) -> bool {
        if old.barrier != self.barrier || old.revision > revision {
            return false;
        }
        if old.revision == revision {
            return true;
        }
        let mut through = old.revision;
        for (at, keys) in self.journal.iter().filter(|(at, _)| *at > old.revision) {
            if through.checked_add(1) != Some(*at) || keys.iter().any(|id| old.keys.contains(id)) {
                return false;
            }
            through = *at;
        }
        if through != revision {
            return false;
        }
        old.revision = revision;
        true
    }
}

impl Store {
    pub(super) fn projection_read_key(&self, key: &str) {
        if self.projection_changes.capturing.get()
            && let Some(id) = decode_id(key)
        {
            self.projection_changes.read(id);
        }
    }

    /// Local previews do not increment the verified store revision.
    pub(crate) fn projection_barrier(&mut self) {
        self.redaction = self.redaction.saturating_add(1);
        self.projection_changes.barrier();
    }

    pub(crate) fn capture_projection<T>(
        &self,
        project: impl FnOnce() -> T,
    ) -> (T, Option<Dependencies>) {
        let changes = &self.projection_changes;
        debug_assert!(!changes.capturing.get());
        changes.enabled.set(true);
        changes.capturing.set(true);
        *changes.reads.borrow_mut() = Some(HashSet::new());
        let value = project();
        changes.capturing.set(false);
        let proof = changes.reads.borrow_mut().take().map(|keys| Dependencies {
            revision: self.revision,
            barrier: changes.barrier,
            keys,
        });
        (value, proof)
    }

    pub(crate) fn projection_unchanged(&self, old: &mut Dependencies) -> bool {
        self.projection_changes.unchanged(self.revision, old)
    }
}
