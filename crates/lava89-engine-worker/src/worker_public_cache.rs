//! Store-first hydration for held public screen identities; never reads account archives.
use super::*;
use lava89_core::cache::{MetadataSnapshot, Record};
use std::collections::BTreeSet;
#[derive(Default)]
pub(super) struct State {
    loading: bool,
    retry_at: u64,
    pub(super) stamp: u64,
    check_at: u64,
    hydration: lava89_core::engine::NoteHydration,
}
impl State {
    pub(super) fn checked(&mut self, stamp: u64) {
        self.stamp = stamp;
        self.check_at = now().saturating_add(5000);
    }
}

pub(super) fn import(h: &mut Host, snapshot: MetadataSnapshot, rows: &[Record]) {
    if !snapshot.rows.is_empty() || !rows.is_empty() {
        h.engine.restore_cache_references(&snapshot.rows, rows);
    }
    h.public_cache.checked(snapshot.stamp);
}
pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let work = {
        let mut h = host.borrow_mut();
        if h.stopped || !h.loaded {
            return;
        }
        if h.public_cache.hydration.pending_due(now()) {
            h.engine.restore_note_bodies();
        }
        for (id, session) in &h.sessions {
            for out in session.borrow_mut().cache_refresh(&h.engine) {
                h.scope.direct(*id, &out);
            }
        }
        let wants = h
            .sessions
            .iter()
            .flat_map(|(id, session)| {
                session
                    .borrow()
                    .cache_unresolved_ids(&h.engine)
                    .into_iter()
                    .filter_map(|(sub, ids)| {
                        let sub = match &h.scope {
                            Sink::Shared { clients, .. } => clients.subscription(*id, &sub),
                            Sink::Dedicated(_) => Some(sub),
                            Sink::Closed => None,
                        }?;
                        Some((sub, ids))
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
        let at = h.time();
        h.engine.cache_references(wants, at);
        if h.public_cache.loading || now() < h.public_cache.retry_at {
            return;
        }
        let Some(db) = h.db.clone() else { return };
        let missing = h.engine.missing_recent_notes();
        let stamp = h.public_cache.stamp;
        let notes = h
            .public_cache
            .hydration
            .due(missing, stamp, now())
            .into_iter();
        let ids: Vec<_> = notes
            .chain(
                h.sessions
                    .values()
                    .flat_map(|s| s.borrow().cache_missing_ids(&h.engine)),
            )
            .collect::<BTreeSet<_>>()
            .into_iter()
            .take(32)
            .collect();
        // A resident reaction needs no ID lookup. Reuse housekeeping turns
        // for one small generation read while a reader remains visible.
        if ids.is_empty()
            && (now() < h.public_cache.check_at
                || !h.sessions.values().any(|session| {
                    let session = session.borrow();
                    !session.preview_hidden && !session.queries.is_empty()
                }))
        {
            return;
        }
        h.public_cache.loading = true;
        (db, ids, h.public_cache.stamp)
    };
    let weak = Rc::downgrade(host);
    wasm_bindgen_futures::spawn_local(async move {
        let begin = crate::measure::now();
        let result = crate::browser::idb_public::references(&work.0, &work.1, work.2).await;
        let Some(host) = weak.upgrade() else { return };
        let mut h = host.borrow_mut();
        h.public_cache.loading = false;
        if h.stopped {
            return;
        }
        h.sign_trace.span(sign_trace::Activity::Idb, begin);
        let begin = crate::measure::now();
        match result {
            Ok((snapshot, rows, scanned)) => {
                let changed = !snapshot.rows.is_empty();
                import(&mut h, snapshot, &rows);
                for id in h.engine.missing_recent_notes() {
                    if scanned.contains(&id) {
                        h.public_cache.hydration.missed(id, now());
                    }
                }
                if scanned.is_empty() && !changed {
                    return;
                }
                h.wake();
                for (id, session) in &h.sessions {
                    let mut session = session.borrow_mut();
                    if !scanned.is_empty() {
                        session.cache_mark_loaded(&scanned);
                    }
                    for out in session.cache_refresh(&h.engine) {
                        h.scope.direct(*id, &out);
                    }
                }
            }
            Err(_) => {
                h.public_cache.retry_at = now().saturating_add(2000);
                post(
                    &h,
                    &Output::Error {
                        req: None,
                        code: "cache-read-failed".into(),
                    },
                );
            }
        }
        h.sign_trace.span(sign_trace::Activity::Cache, begin);
    });
}
