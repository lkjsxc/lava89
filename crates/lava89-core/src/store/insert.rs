//! Verified ingress shares one immutable payload with its persistence lease.
use super::*;

impl Store {
    pub(crate) fn pack_public_act(&mut self, event: NostrEvent) -> Option<Lease> {
        self.compact.pack(event).ok()
    }

    pub(crate) fn insert_accepted_act(
        &mut self,
        event: &NostrEvent,
        lease: Lease,
        relay: &str,
    ) -> Inserted {
        let outcome = self.prepare_insert(event, *lease.id(), *lease.pubkey(), Some(relay));
        if outcome == Inserted::New {
            self.index_inserted(lease, self.weighted);
        }
        outcome
    }

    pub fn insert(&mut self, event: NostrEvent, relay: Option<&str>) -> Inserted {
        self.insert_inner(event, relay, false).0
    }

    pub(crate) fn insert_deferred(&mut self, event: NostrEvent, relay: Option<&str>) -> Inserted {
        self.insert_inner(event, relay, self.weighted).0
    }

    pub(crate) fn insert_leased(
        &mut self,
        event: NostrEvent,
        relay: Option<&str>,
    ) -> (Inserted, Option<Lease>) {
        self.insert_inner(event, relay, self.weighted)
    }

    fn insert_inner(
        &mut self,
        event: NostrEvent,
        relay: Option<&str>,
        deferred: bool,
    ) -> (Inserted, Option<Lease>) {
        let Ok(encoding) = compact::Encoding::of(&event) else {
            return (Inserted::InvalidEncoding, None);
        };
        let outcome = self.prepare_insert(&event, encoding.id(), encoding.author(), relay);
        if outcome == Inserted::InvalidMetadata {
            return (outcome, None);
        }
        let lease = if outcome == Inserted::Duplicate {
            self.events.get(&encoding.id()).cloned()
        } else {
            Some(self.compact.pack_encoded(event, encoding))
        };
        if matches!(outcome, Inserted::New | Inserted::Replaced)
            && let Some(lease) = &lease
        {
            self.index_inserted(lease.clone(), deferred);
        }
        if outcome == Inserted::Stale
            && let Some(lease) = &lease
        {
            self.remember_napplet(lease.clone());
        }
        (outcome, lease)
    }

    fn index_inserted(&mut self, lease: Lease, deferred: bool) {
        self.projection_changes.inserted(&lease, self.revision + 1);
        self.index(lease);
        self.revision += 1;
        if !deferred {
            self.evict();
        }
    }

    fn prepare_insert(
        &mut self,
        event: &NostrEvent,
        id: Id,
        author: Id,
        relay: Option<&str>,
    ) -> Inserted {
        if event.kind != 5
            && (self.was_deleted(&event.id, &event.pubkey) || self.address_was_deleted(event))
        {
            self.apply_verified_deletion(&event.id);
            return Inserted::Deleted;
        }
        if self.events.contains_key(&id) {
            if let Some(relay) = relay {
                self.note_relay(id, relay);
            }
            return Inserted::Duplicate;
        }
        let deadline = match expiration::deadline(event) {
            Ok(Some(at)) if at <= self.now_seconds => {
                self.resolve_eviction(&event.id, false);
                self.record_expiration(&event.id, &event.pubkey);
                return Inserted::Expired;
            }
            Ok(at) => at,
            Err(_) => {
                self.invalid_expiration = self.invalid_expiration.saturating_add(1);
                return Inserted::InvalidExpiration;
            }
        };
        let profile = (event.kind == 0).then(|| Profile::parse(&event.content));
        let mut outcome = Inserted::New;
        if is_replaceable_kind(event.kind) {
            let slot = (author, event.kind);
            if let Some(old) = self
                .replaceable
                .get(&slot)
                .and_then(|id| self.events.get(id))
            {
                // Keep a malformed-only revision for the editor's repair timestamp.
                // Once a usable profile is available, malformed bodies cannot supersede it.
                let old_valid =
                    event.kind == 0 && self.profiles.get(&event.pubkey).is_some_and(|p| p.valid);
                let valid = profile.as_ref().is_some_and(|p| p.valid);
                if old_valid && !valid {
                    return Inserted::InvalidMetadata;
                }
                if (old_valid, old.order.0, std::cmp::Reverse(old.id()))
                    > (valid, event.created_at, std::cmp::Reverse(&id))
                {
                    return Inserted::Stale;
                }
                let old_id = old.id_hex();
                self.archive_napplet(&old_id);
                self.remove(&old_id);
                outcome = Inserted::Replaced;
            }
            self.replaceable.insert(slot, id);
            if let Some(profile) = profile {
                self.profiles
                    .insert(event.pubkey.clone(), Arc::new(profile));
            }
        }
        if let Some(replaced) = self.replace_address(event) {
            match replaced {
                Inserted::Stale => return Inserted::Stale,
                _ => outcome = replaced,
            }
        }
        if event.kind == 5 {
            self.apply_deletion(event);
        }
        if let Some(relay) = relay {
            self.note_relay(id, relay);
        }
        if let Some(deadline) = deadline {
            self.expiry_deadlines.insert((deadline, event.id.clone()));
        }
        self.resolve_eviction(&event.id, relay.is_some_and(|url| url.starts_with("ws")));
        self.access
            .record(&id, self.now_seconds / 60, self.keep.inflation());
        self.record_insert(event, id);
        outcome
    }
}
