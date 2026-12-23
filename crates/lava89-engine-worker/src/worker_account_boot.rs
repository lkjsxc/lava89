//! Account boot never treats unavailable or malformed storage as an empty wallet.
use super::*;
use crate::browser::idb_accounts::{self, Change, Reply};
use crate::browser::idb_public;
use lava89_core::engine::account_storage;
// Retry only a transient failure opening the database. The boot controller
// still owns cancellation. No retries of schema, authority or record checks.
async fn open(signal: &web_sys::AbortSignal) -> Result<web_sys::IdbDatabase, String> {
    for delay in [250, 1_000, 4_000] {
        match idb::open(signal).await {
            Err(reason) if reason == "storage open interrupted" && !signal.aborted() => {}
            result => return result,
        }
        let mut timer = None;
        let wait = js_sys::Promise::new(&mut |resolve, reject| {
            timer = crate::browser::timer::Timer::after(delay, move || {
                let _ = resolve.call0(&JsValue::NULL);
            })
            .ok();
            if timer.is_none() {
                let _ = reject.call0(&JsValue::NULL);
            }
        });
        wasm_bindgen_futures::JsFuture::from(wait)
            .await
            .map_err(|_| "storage unavailable")?;
        drop(timer);
    }
    idb::open(signal).await
}

pub(super) fn load(host: &Rc<RefCell<Host>>) {
    let begin = crate::measure::now();
    let controller = match web_sys::AbortController::new() {
        Ok(value) => value,
        Err(_) => {
            account_failure::fail(&mut host.borrow_mut());
            return;
        }
    };
    let signal = controller.signal();
    host.borrow_mut().account_store.opening = Some(controller);
    let weak = Rc::downgrade(host);
    wasm_bindgen_futures::spawn_local(async move {
        let db = match open(&signal).await {
            Ok(db) => db,
            Err(reason) => {
                if let Some(host) = weak.upgrade() {
                    let mut h = host.borrow_mut();
                    account_failure::fail(&mut h);
                    if !h.stopped && !signal.aborted() && reason == "storage open interrupted" {
                        h.account_store.retry_open = true;
                    }
                }
                return;
            }
        };
        // Public cache reads precede the secret-bearing account snapshot. Abort
        // checks bound stopped-host retention without rebuilding any account data.
        let routes = idb::kv_get(&db, "publication-routes-v1")
            .await
            .ok()
            .flatten();
        if signal.aborted() {
            db.close();
            return;
        }
        let quality = idb::kv_get(&db, "relay-quality-v1").await.ok().flatten();
        let answered = idb::kv_get(&db, "answered-pages-v1").await.ok().flatten();
        let follows = idb::kv_get(&db, lava89_core::engine::follow_drop::KEY)
            .await
            .ok()
            .flatten();
        let traffic = idb::kv_get(&db, lava89_core::engine::traffic::KEY)
            .await
            .ok()
            .flatten();
        if signal.aborted() {
            db.close();
            return;
        }
        let contexts = idb::read_contexts(&db).await;
        if signal.aborted() {
            db.close();
            return;
        }
        let cached = idb::newest_events(&db, 2000).await;
        if signal.aborted() {
            db.close();
            return;
        }
        let complete = match (&cached, idb::count_events(&db).await) {
            (Ok(rows), Ok(count)) => count as usize <= rows.len(),
            _ => false,
        };
        // Capture bodies first, then read authority at least as new as that snapshot.
        // Restore order below remains proofs, contexts, bodies.
        let metadata = idb_public::metadata(&db, &signal).await;
        if signal.aborted() {
            db.close();
            return;
        }
        // An unresolved signed proof cannot be treated as an empty cache.
        // Keep all body/context restoration and ingress behind the boot boundary.
        let Ok(metadata) = metadata else {
            db.close();
            if let Some(host) = weak.upgrade() {
                account_failure::fail(&mut host.borrow_mut());
            }
            return;
        };
        let (loaded, authority) = match idb_accounts::run(&db, Change::Load, &signal).await {
            Ok(Reply::Loaded(value, authority)) => (value, authority),
            _ => {
                db.close();
                if let Some(host) = weak.upgrade() {
                    account_failure::fail(&mut host.borrow_mut());
                }
                return;
            }
        };
        let note_rows = note_outbox::read(&db, &loaded.accounts, &signal).await;
        if signal.aborted() {
            db.close();
            return;
        }
        // Another Worker can commit a deletion during account/outbox reads.
        let metadata = idb_public::recheck(&db, metadata).await;
        let Some(host) = weak.upgrade() else {
            db.close();
            return;
        };
        let mut h = host.borrow_mut();
        if h.stopped || signal.aborted() {
            db.close();
            return;
        }
        let (Ok(note_rows), Ok(metadata)) = (note_rows, metadata) else {
            db.close();
            account_failure::fail(&mut h);
            return;
        };
        h.db = Some(db);
        h.traffic.restore(traffic.as_deref(), now());
        h.account_store.opening = None;
        h.account_store.state = account_storage::State::Ready(loaded.revision);
        h.engine.set_retention_accounts(&loaded.accounts);
        h.engine.set_profile_account(&loaded.accounts);
        h.engine.follow_care_accounts(&loaded.accounts, false);
        h.accounts = loaded.accounts;
        h.engine.cached_history_complete = complete;
        for state in h.accounts.notification_zaps.values_mut() {
            state.normalize();
        }
        h.engine.seen = h.accounts.seen.clone();
        h.engine.notification_ties = h.accounts.notification_ties.clone();
        h.engine.notification_zaps = h.accounts.notification_zaps.clone();
        if let Some(routes) = routes {
            h.engine.network.restore_publication_routes(&routes);
        }
        if let Some(quality) = quality {
            h.engine.network.restore_quality(&quality, now());
        }
        if let Some(answered) = answered {
            h.engine.network.restore_answered(&answered, now());
            h.answered_persisted = h.engine.network.answered_revision();
        }
        if let Some(follows) = follows {
            h.engine.follow_lists.restore(&follows);
        }
        h.engine.store.advance_clock(now() / 1000);
        // Resolve stored names/follows before any view can plan relay work.
        let mut cache_failed = cached.is_err() || contexts.is_err();
        h.engine.restore_cache(&metadata.rows);
        h.public_cache.checked(metadata.stamp);
        if let Ok(contexts) = contexts {
            cache_failed |= h.engine.restore_contexts(contexts).is_err();
        }
        let mut warm_from = None;
        match cached {
            Ok(rows) => {
                h.engine.restore_cache(&rows);
                if !complete {
                    warm_from = rows.iter().map(|row| row.created_at).min();
                }
            }
            Err(_) => h.engine.cached_history_complete = false,
        }
        h.engine.network.note_outbox.enabled = true;
        h.engine.network.note_outbox.require_delivery_owner();
        h.note_outbox.authority = Some(authority);
        for (account, raw) in note_rows {
            cache_failed |= !h.engine.network.note_outbox.restore(&account, &raw);
        }
        h.engine.restore_note_bodies();
        h.loaded = true;
        h.wake();
        for id in h.sessions.keys().copied().collect::<Vec<_>>() {
            let shared = matches!(h.scope, Sink::Shared { .. });
            accounts::ready(&mut h, id, shared);
        }
        let queued = std::mem::take(&mut h.startup);
        // Inspection already observed pre-boot visibility/detach input.
        h.storage.replaying_startup = true;
        for (id, input, stamp) in queued {
            h.receive(id, input, stamp);
        }
        h.storage.replaying_startup = false;
        h.sign_trace.span(sign_trace::Activity::Boot, begin);
        if let Some(oldest) = warm_from {
            cache_warm::start(&host, oldest);
        }
        if cache_failed {
            post(
                &h,
                &Output::Error {
                    req: None,
                    code: "cache-read-failed".into(),
                },
            );
        }
    });
}

pub(super) fn ready(h: &mut Host, id: u64, shared: bool) {
    if h.loaded {
        action_windows::attach_snapshot(h, id);
        accounts::ready(h, id, shared);
    } else if account_failure::failed(h) {
        account_failure::ready(h, id, shared);
    }
}
