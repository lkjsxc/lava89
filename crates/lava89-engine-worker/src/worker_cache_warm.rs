//! After startup, page older receipted disk rows into the resident store so a
//! revisited profile, thread or deeper feed answers from cache before relays.
//! Boot stays bounded at the newest 2000 rows; this runs afterwards, one page
//! per turn, and stops before resident pressure could displace live data.
use super::*;

const PAGE: usize = 250;
const FIRST_DELAY_MS: u32 = 400;
const BETWEEN_MS: u32 = 100;

pub(super) fn start(host: &Rc<RefCell<Host>>, oldest: u64) {
    let weak = Rc::downgrade(host);
    wasm_bindgen_futures::spawn_local(async move {
        let mut upper = oldest;
        // The first page overlaps the boot slice at its oldest second, whose
        // ties the bounded boot read may have cut; resident rows are skipped.
        let mut open = false;
        let mut delay = FIRST_DELAY_MS;
        loop {
            if crate::browser::promise::pause(delay).await.is_err() {
                return;
            }
            delay = BETWEEN_MS;
            let (db, limit, stamp) = {
                let Some(host) = weak.upgrade() else { return };
                let h = host.borrow();
                let Some(db) = h.db.clone() else { return };
                if h.stopped {
                    return;
                }
                (db, h.engine.warm_room().min(PAGE), h.public_cache.stamp)
            };
            if limit < PAGE / 4 {
                return;
            }
            let Ok(rows) = idb::events_before(&db, upper, open, limit).await else {
                return;
            };
            let Ok(snapshot) = crate::browser::idb_public::changes(&db, stamp).await else {
                return;
            };
            let Some(host) = weak.upgrade() else { return };
            let mut h = host.borrow_mut();
            if h.stopped
                || !h
                    .db
                    .as_ref()
                    .is_some_and(|current| js_sys::Object::is(current, &db))
            {
                return;
            }
            public_cache::import(&mut h, snapshot, &[]);
            h.engine.restore_cache_warm(&rows);
            h.wake();
            let Some(next) = rows.iter().map(|row| row.created_at).min() else {
                return;
            };
            if rows.len() < limit {
                return;
            }
            // A page made only of one second cannot advance an inclusive bound.
            open = next == upper;
            upper = next;
        }
    });
}
