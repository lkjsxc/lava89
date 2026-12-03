//! One retained contact-list revision, indexed by pubkey. No independent alias storage.
use super::{Id, Store};
use std::{collections::BTreeMap, sync::Arc};

pub(super) type Cache = Option<(Id, Arc<BTreeMap<String, String>>)>;

impl Store {
    pub(crate) fn petnames(&self, account: Option<&str>) -> Arc<BTreeMap<String, String>> {
        let Some(account) = account else {
            return Arc::default();
        };
        let Some(lease) = self.replaceable_lease(account, 3) else {
            return Arc::default();
        };
        let id = *lease.id();
        let mut cache = self.petname_cache.borrow_mut();
        if let Some((known, names)) = cache.as_ref()
            && *known == id
        {
            return names.clone();
        }
        let mut names = BTreeMap::new();
        let event = lease.materialize();
        // A list is bounded by the event payload limit. Cache exactly one revision;
        // the map holds at most one 64-character label per valid contact.
        for tag in &event.tags {
            if let [kind, key, _, value, ..] = tag.as_slice()
                && kind == "p"
                && lava89_protocol::is_pubkey(key)
            {
                let value = value.trim();
                if !value.is_empty() && value.chars().count() <= 64 {
                    names.entry(key.clone()).or_insert_with(|| value.into());
                }
            }
        }
        let names = Arc::new(names);
        *cache = Some((id, names.clone()));
        names
    }
}
