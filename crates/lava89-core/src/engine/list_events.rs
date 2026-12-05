//! Finite bookmark membership follows the decrypted/public tag set in tag order.
//! Temporary membership is bounded by the retained list payload and event store.
use super::{
    protocol::{Query, Source},
    settings::PrivateLists,
};
use crate::store::{Event, Store};
use std::collections::BTreeSet;
pub(super) fn events(store: &Store, q: &Query, private: &PrivateLists) -> Vec<Event> {
    if q.source == Source::Pins {
        return super::pins::events(store, q);
    }
    if q.source != Source::Bookmarks {
        return super::query::events(store, q);
    }
    let Some(list) = q
        .account
        .as_deref()
        .and_then(|a| store.replaceable(a, 10003))
    else {
        return vec![];
    };
    let mut seen = BTreeSet::new();
    let ids = |tag: &Vec<String>| {
        tag.first()
            .is_some_and(|key| key == "e")
            .then(|| tag.get(1))
            .flatten()
            .cloned()
    };
    list.tags
        .iter()
        .filter_map(ids)
        .filter(|id| store.reader_tag_visible(&list.pubkey, 10003, &["e", id]))
        .chain(private.get(&list.id).into_iter().flatten().filter_map(ids))
        .filter(|id| lava89_protocol::is_event_id(id) && seen.insert(id.clone()))
        .filter_map(|id| store.get(&id))
        .filter(|event| super::query::matches_note(store, q, event))
        .collect()
}

impl super::Engine {
    pub(in crate::engine) fn edit_list(
        &self,
        e: &mut lava89_protocol::UnsignedNostrEvent,
        key: &str,
        target: String,
        value: bool,
    ) -> Result<(), &'static str> {
        // Cache absence needs successful, untruncated relay lookups as evidence.
        let previous = self.store.replaceable(&e.pubkey, e.kind);
        if previous.is_none() && !self.network.list_loaded(&self.store, &e.pubkey, e.kind) {
            return Err("list-not-loaded");
        }
        if let Some(previous) = previous {
            if !value
                && !previous.content.is_empty()
                && !(previous.kind == 3
                    && serde_json::from_str::<serde_json::Value>(&previous.content)
                        .is_ok_and(|v| v.is_object()))
                && !previous
                    .tags
                    .iter()
                    .any(|t| t.first().is_some_and(|k| k == key) && t.get(1) == Some(&target))
            {
                return Err("private-list-edit-unsupported");
            }
            e.tags = previous.tags.clone();
            e.content = previous.content.clone();
            e.created_at = e.created_at.max(previous.created_at.saturating_add(1));
        }
        if matches!(e.kind, 3 | 10005)
            && value
            && e.tags
                .iter()
                .any(|t| t.first().is_some_and(|k| k == key) && t.get(1) == Some(&target))
        {
            return Ok(());
        }
        e.tags
            .retain(|t| !(t.first().is_some_and(|s| s == key) && t.get(1) == Some(&target)));
        if value {
            e.tags.push(vec![key.into(), target]);
        }
        Ok(())
    }
}
