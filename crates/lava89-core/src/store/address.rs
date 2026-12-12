use super::{Event, Lease, Store, decode_id};
use lava89_nips::address::Coordinate;
use lava89_protocol::compare_events_desc;

impl Store {
    /// Best retained revision of an exact address, using NIP-01's lowest-ID tie break.
    pub(crate) fn addressed(&self, coordinate: &Coordinate) -> Option<Event> {
        self.addressed_lease(coordinate)
            .map(|event| event.materialize())
    }

    pub(crate) fn addressed_lease(&self, coordinate: &Coordinate) -> Option<&Lease> {
        let kind = u64::from(coordinate.kind);
        if kind == 0 {
            self.projection_read_key(&coordinate.pubkey);
        }
        if kind == 0
            && !self
                .profiles
                .get(&coordinate.pubkey)
                .is_some_and(|p| p.valid)
        {
            return None;
        }
        if kind < 30000 {
            return self.replaceable_lease(&coordinate.pubkey, kind);
        }
        let id = self.addressable.get(&(
            decode_id(&coordinate.pubkey)?,
            kind,
            coordinate.identifier.clone(),
        ))?;
        self.events.get(id)
    }

    pub(super) fn replace_address(
        &mut self,
        event: &lava89_protocol::NostrEvent,
    ) -> Option<super::Inserted> {
        let identifier = super::weighted::identifier(event)?;
        let key = (decode_id(&event.pubkey)?, event.kind, identifier.to_owned());
        let old = self
            .addressable
            .get(&key)
            .and_then(|id| self.events.get(id))
            .map(|e| e.materialize());
        if let Some(old) = &old {
            if compare_events_desc(old, event).is_lt() {
                return Some(super::Inserted::Stale);
            }
            self.archive_napplet(&old.id);
            self.remove(&old.id);
        }
        self.addressable.insert(key, decode_id(&event.id)?);
        old.map(|_| super::Inserted::Replaced)
    }
}
