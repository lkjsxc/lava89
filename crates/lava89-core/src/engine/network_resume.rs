//! An interrupted exact-ID page can omit only verified, resident immutable IDs.
//! Timestamp minima from partial, unordered pages are never continuation proof.
use super::*;
use crate::store::Store;

impl Network {
    pub fn tick(&mut self, now: u64) {
        self.tick_with_store(now, None);
    }

    pub fn connected(&mut self, relay: &str, now: u64) {
        self.connected_with_store(relay, now, None);
    }
}

impl Request {
    pub(super) fn resume_ids(
        &self,
        wire: &mut NostrFilter,
        limit: u64,
        store: Option<&Store>,
    ) -> bool {
        let (Some(store), Some(ids)) = (store, wire.ids.as_mut()) else {
            return false;
        };
        // A truncated selector could reveal older IDs outside the original
        // newest-L page. Keep the original logical quota and inclusive bounds.
        if !self.asked
            || self.live
            || self.members.iter().any(|owner| owner.starts_with("~dm"))
            || wire.kinds.as_ref().is_some_and(|kinds| {
                kinds
                    .iter()
                    .any(|&kind| !stats_relay::publication_kind_is_public(kind))
            })
            || !self.owns_time(None)
            || self.cached_until.is_some()
            || self.verification_retry
            || wire.search.is_some()
            || limit as usize != self.page_limit
            || ids.len() > self.page_limit
            || !ids.iter().all(|id| lava89_protocol::is_event_id(id))
            || self.received.is_empty()
            || !self.received.verified()
            || !self.received.iter().all(|id| {
                ids.contains(id)
                    && store
                        .lease(id)
                        .is_some_and(|event| stats_relay::publication_kind_is_public(event.kind))
            })
        {
            return false;
        }
        // Even when every ID is held, do not manufacture EOSE or send an empty
        // selector. Preserve the normal completion handshake in that case.
        if self.received.len() >= ids.len() {
            return false;
        }
        ids.retain(|id| !self.received.contains(id));
        true
    }
}

#[cfg(test)]
#[path = "network_resume_test.rs"]
mod tests;
