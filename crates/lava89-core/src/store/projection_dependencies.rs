//! A bounded insert journal shared by independent selection and native-row
//! proofs. A read set cannot prove that a new event fails a query.
//! Unknown revisions, removals and local edits fail closed. Event and author
//! identities share a namespace: an alias can cause a miss, never a false hit.
use super::{Id, Lease, Store, decode_id};
use std::{
    cell::{Cell, OnceCell, RefCell},
    collections::{HashSet, VecDeque},
    sync::Arc,
};

const READ_KEYS: usize = 2048;
const CHANGE_KEYS: usize = 64;
const CHANGES: usize = 128;

pub(crate) struct Cursor {
    revision: Cell<Option<u64>>,
    epoch: Arc<()>,
}

impl Cursor {
    pub(crate) fn invalidate(&self) {
        self.revision.set(None);
    }
}

pub(crate) struct Dependencies {
    cursor: Cursor,
    keys: HashSet<Id>,
}

#[derive(Default)]
pub(super) struct Changes {
    // Identity also distinguishes replacement stores and edits without a
    // revision. No journal allocation before the first captured window.
    epoch: OnceCell<Arc<()>>,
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
        self.epoch.take();
        self.journal.clear();
    }

    pub(super) fn inserted(&mut self, event: &Lease, revision: u64) {
        if self.epoch.get().is_none() {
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

    fn cursor(&self, revision: u64) -> Cursor {
        Cursor {
            revision: Cell::new(Some(revision)),
            epoch: self.epoch.get_or_init(Arc::default).clone(),
        }
    }

    fn unchanged(&self, revision: u64, old: &Cursor, affects: impl Fn(&[Id]) -> bool) -> bool {
        let Some(start) = old.revision.get() else {
            return false;
        };
        if self
            .epoch
            .get()
            .is_none_or(|epoch| !Arc::ptr_eq(epoch, &old.epoch))
            || start > revision
        {
            return false;
        }
        if start == revision {
            return true;
        }
        let mut through = start;
        for (at, keys) in self.journal.iter().filter(|(at, _)| *at > start) {
            if through.checked_add(1) != Some(*at) || affects(keys) {
                return false;
            }
            through = *at;
        }
        if through != revision {
            return false;
        }
        old.revision.set(Some(revision));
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

        changes.capturing.set(true);
        *changes.reads.borrow_mut() = Some(HashSet::new());
        let value = project();
        changes.capturing.set(false);
        let proof = changes.reads.borrow_mut().take().map(|keys| Dependencies {
            cursor: changes.cursor(self.revision),
            keys,
        });
        (value, proof)
    }

    pub(crate) fn projection_unchanged(&self, old: &mut Dependencies) -> bool {
        self.projection_changes
            .unchanged(self.revision, &old.cursor, |keys| {
                keys.iter().any(|id| old.keys.contains(id))
            })
    }

    pub(crate) fn selection_cursor(&self) -> Cursor {
        self.projection_changes.cursor(self.revision)
    }

    pub(crate) fn selection_unchanged(
        &self,
        cursor: &Cursor,
        affects: impl Fn(&super::compact::CompactEvent) -> bool,
    ) -> bool {
        // First key is the inserted ID. Its immutable compact descriptor is
        // still resident: every removal/replacement breaks the epoch first.
        self.projection_changes
            .unchanged(self.revision, cursor, |keys| {
                keys.first()
                    .and_then(|id| self.events.get(id))
                    .is_none_or(|e| affects(e))
            })
    }
}
