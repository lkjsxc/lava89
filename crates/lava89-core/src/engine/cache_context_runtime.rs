//! Restore complete public contexts before views and acknowledge only durable commits.
use super::{ContextBatch, Engine, Restored, context_state::Committed};
use crate::cache::context::{CONTEXT_BYTES, CONTEXT_RECORDS, CONTEXT_TARGETS, Context};

impl Engine {
    pub(in crate::engine) fn cache_read(&mut self, sub: &str, ids: &[String], now: u64) {
        let Some(view) = self.views.get(sub).filter(|view| view.visible) else {
            return;
        };
        let ids: Vec<_> = ids
            .iter()
            .take(32)
            .filter(|id| {
                view.rows.iter().any(|row| {
                    row.hidden_reason.is_none()
                        && crate::engine::zap_visible::matches_anchor(&self.store, row, id, view)
                })
            })
            .cloned()
            .collect();
        self.read_contexts.touch(&ids, now);
    }
    pub fn restore_contexts(&mut self, contexts: Vec<Context>) -> Result<(), &'static str> {
        if contexts.len() > CONTEXT_TARGETS
            || contexts.iter().map(|c| c.rows.len()).sum::<usize>() > CONTEXT_RECORDS
            || serde_json::to_vec(&contexts)
                .map_err(|_| "read context encoding failed")?
                .len()
                > CONTEXT_BYTES
        {
            return Err("read contexts exceed budget");
        }
        // Validate the whole manifest before mutation. Keep its checked bodies
        // only through insertion, bounded by the same journal limits above.
        let mut entries = Vec::with_capacity(contexts.len());
        let mut events = Vec::new();
        let mut deleted = Vec::new();
        let mut proofs = Vec::new();
        for context in contexts {
            let checked = context.checked()?;
            if context.lineage.is_empty() {
                return Err("uncommitted read context");
            }
            if checked.values().any(|event| context.deletes_target(event)) {
                deleted.push(context.target.clone());
            }
            proofs.extend(context.zaps.iter().cloned());
            let members = checked
                .into_iter()
                .map(|(id, event)| {
                    let identity = (event.pubkey.clone(), event.kind);
                    events.push(event);
                    (id, identity)
                })
                .collect();
            entries.push(Committed { context, members });
        }
        // Signed deletion fences must precede the bodies they suppress.
        events.sort_by(|a, b| (a.kind != 5, &a.id).cmp(&(b.kind != 5, &b.id)));
        self.store.pin_checked_contexts(&events)?;
        self.trim_store();
        self.restore_records(events.into_iter().map(|e| Ok(Restored::Verified(e))), false);
        for target in deleted {
            self.store.confirm_verified_deletion(&target);
        }
        self.zaps
            .receipts
            .restore_checked(&self.store, &proofs)
            .map_err(|_| "zap context restore failed")?;
        self.read_contexts.install(entries);
        self.read_contexts.restore_deletions(&self.store);
        self.read_contexts
            .receipts_restored(self.zaps.receipts.revision());
        // Prime retained receipt candidates before any row can project a zero total.
        self.zap_tick(self.network.now);
        self.invalidate();
        Ok(())
    }
    pub fn contexts_committed(
        &mut self,
        batch: &ContextBatch,
        contexts: Option<Vec<Context>>,
    ) -> Result<(), &'static str> {
        if let Some(contexts) = contexts {
            self.restore_contexts(contexts)?;
        }
        self.read_contexts
            .committed(batch, self.zaps.receipts.revision());
        Ok(())
    }
}
