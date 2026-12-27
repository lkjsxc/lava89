//! Engine construction and output draining.
use super::*;
#[path = "public_act_delivery.rs"]
mod public_act_delivery;
impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}
impl Engine {
    pub fn new() -> Self {
        let network = Network::default();
        let mut store = Store::with_caps(16000, 4000).weight_retention();
        store.fetches = network.fetches.clone();
        Self {
            local_reads: Default::default(),
            care: Default::default(),
            follow_lists: Default::default(),
            previews: Default::default(),
            zaps: Default::default(),
            zap_demand: Default::default(),
            dm_wants: vec![],
            pending_publications: 0,
            pace: Default::default(),
            note_routes: note_routes::NoteRoutes::default(),
            tentative_notes: std::collections::BTreeSet::new(),
            tentative_chat: std::collections::BTreeSet::new(),
            channel_creates: BTreeMap::new(),
            channel_pending: BTreeMap::new(),
            client_tag: true,
            client_tag_accounts: BTreeMap::new(),
            writable_profile_account: None,
            client_info: Default::default(),
            emoji_history: Default::default(),
            activity_data: Default::default(),
            emoji_pending: BTreeMap::new(),
            discovery_accounts: vec![],
            saved_retention_accounts: vec![],
            discovery_relays: vec![],
            servers: BTreeMap::new(),
            server_revision: 0,
            private_lists: BTreeMap::new(),
            private_reads: Default::default(),
            seen: BTreeMap::new(),
            notification_ties: BTreeMap::new(),
            notification_zaps: BTreeMap::new(),
            #[cfg(test)]
            notification_cards: Default::default(),
            #[cfg(test)]
            notification_candidates: Default::default(),
            metrics: Default::default(),
            store,
            read_contexts: Default::default(),
            cached_history_complete: true,
            signed_out_global_filter: true,
            pending: Default::default(),
            network,
            views: BTreeMap::new(),
            signing: BTreeMap::new(),
            rsvp_flights: Default::default(),
            outgoing: vec![],
            sound_dm: Default::default(),
            verifier: Default::default(),
            queue: VecDeque::new(),
            queued_ids: Default::default(),
            queue_bytes: 0,
            pressure_cursor: 0,
            last_flush: 0,
            verified: 0,
            rejected: 0,
            dropped: 0,
            delivery_sequence: 0,
            calendar: Box::new(crate::calendar::Utc),
        }
    }
    pub fn drain(&mut self) -> Vec<Output> {
        let mut result = std::mem::take(&mut self.outgoing);
        let mut network = self.network.drain_output();
        self.settle_public_acts(&network);
        self.settle_rsvps(&mut network);
        result.append(&mut self.outgoing);
        result.extend(network);
        let mut removed = false;
        for output in &result {
            removed |= self.settle_chat(output);
            if let Output::Result {
                id: Some(id),
                error: None,
                deliveries,
                ..
            } = output
                && deliveries.iter().any(|d| d.state == "accepted")
                && self.store.lease(id).is_none()
                && self.network.note_outbox.committed_body(id).is_some()
                && self.confirmed_note_lease(id).is_some()
            {
                self.invalidate();
            }
            if let Output::Result {
                id: Some(id),
                error: None,
                deliveries,
                ..
            } = output
                && self
                    .store
                    .lease(id)
                    .is_some_and(|event| event.kind == crate::engine::custom_feed::catalog::KIND)
            {
                for delivery in deliveries
                    .iter()
                    .filter(|delivery| delivery.state == "accepted")
                {
                    self.store.note_seen(id, &delivery.relay);
                }
            }
            if let Output::Result {
                id: Some(id),
                error,
                ..
            } = output
                && !self.network.note_outbox.pending(id)
                && self.tentative_notes.remove(id)
            {
                self.pending.cancel_reservation(id);
                if error
                    .as_deref()
                    .is_some_and(|code| matches!(code, "no-relays" | "relay-unreachable"))
                {
                    removed |= self.store.discard_unseen_note(id);
                }
            }
        }
        if removed {
            self.invalidate();
        }
        self.channel_outputs(result)
    }
}
