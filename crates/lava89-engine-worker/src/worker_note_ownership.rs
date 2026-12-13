//! Hashed Worker graphs share the same per-event delivery lock and durable outcome.
use super::*;
use crate::browser::idb_authority::{Guard, try_note_owner};
use lava89_core::engine::network::note_outbox::{NoteOutbox, Phase};

#[derive(Default)]
pub(super) struct DeliveryOwners {
    // Both maps are bounded by the pending outbox. Guards survive the last frame until its outcome commits.
    guards: BTreeMap<String, Guard>,
    checking: BTreeMap<String, u64>,
}

pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let (db, jobs) = {
        let mut h = host.borrow_mut();
        if h.stopped || !h.loaded {
            return;
        }
        let Some(db) = h.db.clone() else { return };
        let h = &mut *h;
        let owners = &mut h.note_outbox.delivery;
        let outbox = &mut h.engine.network.note_outbox;
        owners.guards.retain(|id, _guard| {
            let keep = outbox.needs_delivery_owner(id);
            if !keep {
                outbox.set_delivery_owner(id, false);
            }
            keep
        });
        owners.checking.retain(|id, _| outbox.pending(id));
        let at = now();
        let mut jobs = BTreeMap::<String, Vec<String>>::new();
        for (id, account) in outbox.delivery_candidates() {
            if owners.checking.get(&id).is_some_and(|until| at < *until) {
                continue;
            }
            owners.checking.insert(id.clone(), u64::MAX);
            jobs.entry(account).or_default().push(id);
        }
        if jobs.is_empty() {
            return;
        }
        (db, jobs)
    };
    let weak = Rc::downgrade(host);
    wasm_bindgen_futures::spawn_local(async move {
        for (account, ids) in jobs {
            let mut acquired = Vec::new();
            for id in &ids {
                if let Ok(Some(guard)) = try_note_owner(id).await {
                    acquired.push((id, guard));
                }
            }
            // The previous owner may have received an OK after this graph booted.
            let raw = if acquired.is_empty() {
                None
            } else {
                idb::kv_get(&db, &storage_key(&account))
                    .await
                    .ok()
                    .flatten()
            };
            let Some(host) = weak.upgrade() else { return };
            let mut h = host.borrow_mut();
            if h.stopped {
                return;
            }
            for id in &ids {
                h.note_outbox
                    .delivery
                    .checking
                    .insert(id.clone(), now() + 1_000);
            }
            let Some(mut statuses) = raw.as_deref().and_then(NoteOutbox::durable_statuses) else {
                continue;
            };
            let at = h.time();
            for (id, guard) in acquired {
                let Some(status) = statuses.remove(id) else {
                    continue;
                };
                match status.phase {
                    Phase::Sending | Phase::Retrying => {
                        if !h.engine.network.note_outbox.pending(id) {
                            continue;
                        }
                        h.note_outbox.delivery.guards.insert(id.clone(), guard);
                        h.engine.network.grant_note_delivery(id, at);
                    }
                    Phase::Sent | Phase::Refused | Phase::Discarded => {
                        h.engine.reconcile_signed_note(status);
                    }
                }
            }
            h.wake();
        }
    });
}
