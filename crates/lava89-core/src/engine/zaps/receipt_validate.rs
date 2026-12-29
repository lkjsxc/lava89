use super::*;
impl Receipts {
    /// Standalone callers may drain the bounded FIFO; runtime uses current targets.
    pub fn advance(&mut self, store: &Store, providers: &Providers, now: u64, budget: usize) {
        for _ in 0..budget.min(4) {
            let Some(id) = self.queue.first_key_value().map(|(_, id)| id.clone()) else {
                break;
            };
            self.validate_id(store, providers, &id, now);
        }
    }
    pub(super) fn validate_id(&mut self, store: &Store, providers: &Providers, id: &str, now: u64) {
        self.unqueue(id);
        let Some(entry) = self.entries.get(id) else {
            return;
        };
        let Some(recipient) = &entry.recipient else {
            return;
        };
        let Some(raw) = store.get(id) else { return };
        if entry.checked.as_ref().is_some_and(Checked::unsettled) {
            return self.settle(store, id);
        }
        let Some(proof) = providers.get(store, recipient, now) else {
            if let Some(binding) = providers.unasked(store, recipient) {
                let result = receipt::claim(store, &raw, binding, now);
                self.claim(id, &binding.profile, result, store, now);
            } else if entry.claim.as_ref().is_some_and(Checked::unsettled) {
                self.settle(store, id);
            }
            return;
        };
        let mut retry_capacity = false;
        let result = receipt(store, &raw, proof.clone(), now).and_then(|mut value| {
            if let Some(existing) = self.identities.get(&value.proof) {
                value.proof = existing.clone();
            } else if self.identities.len() < MAX_HISTORICAL_IDENTITIES {
                self.identities.insert(value.proof.clone());
            } else {
                retry_capacity = true;
                return Err(Failure::TooLarge);
            }
            Ok(value)
        });
        self.detach(id);
        if let Some(entry) = self.entries.get_mut(id) {
            entry.claim = None;
            entry.checked = Some(Checked {
                revision: entry.target.as_ref().and_then(|t| t.revision(store)),
                attempt: Arc::downgrade(&proof),
                provisional: result.as_ref().is_ok_and(|v| !v.target.held(store)),
                result,
                retry_capacity,
                at: now,
            });
        }
        self.attach(id);
        self.revision = self.revision.saturating_add(1);
    }
}
