//! Compact indexes share payload handles and preserve binary ID tie ordering.
use super::*;

impl Store {
    pub fn seen_on(&self, id: &str) -> Vec<String> {
        decode_id(id)
            .and_then(|id| self.seen_on.get(&id))
            .into_iter()
            .flatten()
            .map(|atom| atom.text().into_owned())
            .collect()
    }

    pub(super) fn note_relay(&mut self, id: Id, relay: &str) {
        let seen = self.seen_on.entry(id).or_default();
        if seen.len() < MAX_SEEN_RELAYS && !seen.iter().any(|r| r.as_str() == Some(relay)) {
            let before = seen.capacity();
            self.source_revision = self.source_revision.saturating_add(1);
            seen.push(self.compact.text(relay));
            self.seen_on_bytes += (seen.capacity() - before) * std::mem::size_of::<AtomRef>();
        }
    }

    /// Records that `relay` served a held event again; true when that is new. Bound: six relays per event.
    pub fn note_seen(&mut self, id: &str, relay: &str) -> bool {
        let Some(id) = decode_id(id).filter(|id| self.events.contains_key(id)) else {
            return false;
        };
        let before = self.seen_on.get(&id).map_or(0, Vec::len);
        self.note_relay(id, relay);
        self.seen_on.get(&id).map_or(0, Vec::len) > before
    }

    pub(super) fn index(&mut self, event: Lease) {
        if event.kind == 3 {
            self.follow_graph.invalidate(&event.pubkey_hex());
        }
        self.payload_bytes += event.wire_bytes;
        let key = OrderedEvent(event.clone());
        self.by_time.insert(key.clone());
        self.by_author
            .entry(*event.pubkey())
            .or_default()
            .insert(key.clone());
        for author in event.tag_ids("p") {
            self.by_tag_p
                .entry(*author)
                .or_default()
                .insert(key.clone());
        }
        for target in event.tag_ids("e").chain(event.tag_ids("q")) {
            let list = self.by_tag_e.entry(*target).or_default();
            if !list.iter().any(|old| old.id() == event.id()) {
                list.push(event.clone());
            }
        }
        if matches!(event.kind, 7 | 1111) {
            for address in event.tag_values("a").filter(|a| {
                event.kind == 1111 || a.starts_with("15129:") || a.starts_with("35129:")
            }) {
                let list = self
                    .by_comment_address
                    .entry(address.into_owned())
                    .or_default();
                if !list.iter().any(|old| old.id() == event.id()) {
                    list.push(event.clone());
                }
            }
        }
        self.index_room(&event);
        self.events.insert(*event.id(), event);
    }

    pub(super) fn remove(&mut self, id: &str) {
        let Some(binary) = decode_id(id) else { return };
        let Some(event) = self.events.remove(&binary) else {
            return;
        };
        // Removals can occur before their enclosing insertion advances revision.
        self.projection_barrier();
        if let Some(at) = event.expires_at {
            self.expiry_deadlines.remove(&(at, id.to_owned()));
        }
        self.generations.remove(&binary);
        self.access.remove(&binary);
        if let Some(d) = event.identifier() {
            self.addressable
                .remove(&(*event.pubkey(), event.kind, d.into_owned()));
        }
        self.snapshot_revision = self.revision;
        if crate::kinds::policy(event.kind).openable {
            self.history_removals = self.history_removals.wrapping_add(1);
        }
        self.payload_bytes = self.payload_bytes.saturating_sub(event.wire_bytes);
        if is_replaceable_kind(event.kind) {
            self.replaceable.remove(&(*event.pubkey(), event.kind));
            if event.kind == 3 {
                self.follow_graph.invalidate(&event.pubkey_hex());
                self.follows_cache.get_mut().remove(&binary);
            }
            if event.kind == 0 {
                self.profiles.remove(&event.pubkey_hex());
                self.verified_nip05.remove(&event.pubkey_hex());
            }
        }
        let key = OrderedEvent(event.clone());
        self.by_time.remove(&key);
        if let Some(set) = self.by_author.get_mut(event.pubkey()) {
            set.remove(&key);
        }
        if self
            .by_author
            .get(event.pubkey())
            .is_some_and(BTreeSet::is_empty)
        {
            self.by_author.remove(event.pubkey());
        }
        for pubkey in event.tag_ids("p") {
            if let Some(set) = self.by_tag_p.get_mut(pubkey) {
                set.remove(&key);
                if set.is_empty() {
                    self.by_tag_p.remove(pubkey);
                }
            }
        }
        for target in event.tag_ids("e").chain(event.tag_ids("q")) {
            if let Some(list) = self.by_tag_e.get_mut(target) {
                list.retain(|item| item.id() != &binary);
                if list.is_empty() {
                    self.by_tag_e.remove(target);
                }
            }
        }
        if matches!(event.kind, 7 | 1111) {
            for address in event.tag_values("a").filter(|a| {
                event.kind == 1111 || a.starts_with("15129:") || a.starts_with("35129:")
            }) {
                if let Some(list) = self.by_comment_address.get_mut(address.as_ref()) {
                    list.retain(|comment| comment.id() != &binary);
                    if list.is_empty() {
                        self.by_comment_address.remove(address.as_ref());
                    }
                }
            }
        }
        self.unindex_room(&event);
        if let Some(seen) = self.seen_on.remove(&binary) {
            self.seen_on_bytes -= seen.capacity() * std::mem::size_of::<AtomRef>();
        }
    }
}
