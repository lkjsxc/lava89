use super::{
    decode::{self, Decoded},
    *,
};
use crate::engine::{protocol, query_hidden, settings::strict_relay};
use crate::store::compact::Lease;
use lava89_nips::address::Coordinate;

impl Reader<'_> {
    fn muted(&self, key: &str, value: &str) -> bool {
        let (public, hidden) = self
            .engine
            .store
            .reader_mute_tags(self.account, &self.engine.private_lists);
        public.iter().chain(&hidden).any(|tag| {
            tag.first().is_some_and(|s| s == key) && tag.get(1).is_some_and(|s| s == value)
        })
    }

    fn removed(&self, id: &str) -> bool {
        let store = &self.engine.store;
        store.verified_deleted(id)
            || store.verified_expired(id)
            || store
                .expires_at(id)
                .is_some_and(|end| end <= self.now_ms / 1000)
    }

    fn hidden(&self, lease: &Lease) -> bool {
        let store = &self.engine.store;
        if !decode::allowed(lease.kind) || store.reader_deleted(self.account, &lease.id_hex()) {
            return true;
        }
        let event = lease.materialize();
        // Kind 0 is retained independently of the public note expiry index.
        // A diagnostic must never use a stale claim as reciprocal evidence.
        if event.kind == 0
            && lava89_nips::metadata::expiration_tags(&event.tags)
                .map_or(true, |end| end.is_some_and(|at| at <= self.now_ms / 1000))
        {
            return true;
        }
        let q = protocol::Query {
            account: Some(self.account.into()),
            ..Default::default()
        };
        store.was_deleted(&event.id, &event.pubkey)
            || query_hidden::reason(store, &q, &event, &self.engine.private_lists).is_some()
    }

    pub(super) fn restricted_key(&self, key: &str) -> bool {
        self.muted("p", key)
            || self
                .engine
                .store
                .replaceable_lease(key, 0)
                .is_some_and(|lease| self.removed(&lease.id_hex()) || self.hidden(lease))
    }

    pub(super) fn reference(&self, decoded: Decoded) -> Result<Outcome, Error> {
        let store = &self.engine.store;
        let reference = decoded.reference;
        let mut evidence = EventEvidence {
            availability: CacheStatus::NotRetained,
            coverage: Coverage::RetainedPositiveOnly,
            event: None,
            observations: vec![],
        };
        let lease = match &reference {
            PublicReference::Event { id } => {
                if self.muted("e", id)
                    || store.reader_deleted(self.account, id)
                    || decoded
                        .author
                        .as_deref()
                        .is_some_and(|key| self.muted("p", key))
                {
                    return Ok(Outcome::Restricted);
                }
                if self.removed(id) {
                    evidence.availability = CacheStatus::DeletedOrExpired;
                }
                store.lease(id)
            }
            PublicReference::Key { pubkey } => {
                if self.muted("p", pubkey) {
                    return Ok(Outcome::Restricted);
                }
                store
                    .addressed_lease(&Coordinate {
                        kind: 0,
                        pubkey: pubkey.clone(),
                        identifier: String::new(),
                    })
                    .cloned()
            }
            PublicReference::Coordinate {
                kind,
                pubkey,
                identifier,
            } => {
                if self.muted("p", pubkey) {
                    return Ok(Outcome::Restricted);
                }
                store
                    .addressed_lease(&Coordinate {
                        kind: *kind,
                        pubkey: pubkey.clone(),
                        identifier: identifier.clone(),
                    })
                    .cloned()
            }
        };
        if let Some(lease) = lease {
            if self.hidden(&lease) {
                return Ok(Outcome::Restricted);
            }
            let id = lease.id_hex();
            if self.removed(&id) {
                evidence.availability = CacheStatus::DeletedOrExpired;
            } else {
                let pubkey = lease.pubkey_hex();
                if decoded.author.is_some_and(|key| key != pubkey)
                    || decoded.kind.is_some_and(|kind| kind != lease.kind)
                {
                    return Err(Error::Invalid);
                }
                if lease.order.0 > MAX_SAFE_INTEGER {
                    return Err(Error::TooLarge);
                }
                evidence.availability = CacheStatus::Held;
                evidence.observations = observations(store.seen_on(&id));
                evidence.event = Some(PublicEventIdentity {
                    id,
                    pubkey,
                    kind: lease.kind as u16,
                    created_at: lease.order.0,
                });
            }
        }
        Ok(Outcome::Reference {
            reference,
            evidence,
        })
    }
}

fn observations(sources: Vec<String>) -> Vec<RelayObservation> {
    let mut seen = std::collections::BTreeSet::new();
    sources
        .into_iter()
        .filter(|s| s.len() <= 255)
        .filter_map(|url| strict_relay(&url))
        .filter(|url| url.len() <= 255 && seen.insert(url.clone()))
        .take(6)
        .map(|relay| RelayObservation { relay })
        .collect()
}
