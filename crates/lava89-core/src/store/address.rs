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
                self.remember_article_version(event, identifier);
                return Some(super::Inserted::Stale);
            }
            self.remember_article_version(old, identifier);
            self.archive_napplet(&old.id);
            self.remove(&old.id);
        }
        self.addressable.insert(key, decode_id(&event.id)?);
        old.map(|_| super::Inserted::Replaced)
    }
    fn remember_article_version(&mut self, event: &lava89_protocol::NostrEvent, identifier: &str) {
        if event.kind != 30023 || identifier.len() > 1024 {
            return;
        }
        let Some(id) = decode_id(&event.id) else {
            return;
        };
        if !self.article_versions.contains_key(&id) && self.article_versions.len() == 256 {
            self.article_versions.clear();
        }
        self.article_versions
            .insert(id, format!("30023:{}:{identifier}", event.pubkey));
    }

    pub(crate) fn superseded_article(&self, id: &str) -> Option<&str> {
        self.article_versions
            .get(&decode_id(id)?)
            .map(String::as_str)
    }

    pub(crate) fn has_superseded_articles(&self) -> bool {
        !self.article_versions.is_empty()
    }
}
