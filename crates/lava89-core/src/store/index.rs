//! Compact indexes share payload handles and preserve binary ID tie ordering.
use super::*;

impl Store {
    pub(super) fn note_relay(&mut self, id: Id, relay: &str) {
        let seen = self.seen_on.entry(id).or_default();
        if seen.len() < MAX_SEEN_RELAYS && !seen.iter().any(|r| r.as_str() == Some(relay)) {
            let before = seen.capacity();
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
        if event.kind == 7 {
            for address in event.tag_values("a").filter(|a| napplet_address(a)) {
                let list = self
                    .by_comment_address
                    .entry(address.into_owned())
                    .or_default();
                if !list.iter().any(|old| old.id() == event.id()) {
                    list.push(event.clone());
                }
            }
        }
        if event.kind == crate::comments::KIND
            && let Some(relation) = crate::comments::relation(&event.materialize())
        {
            self.comment_parents
                .entry(relation.parent.identity.key())
                .or_default()
                .push(event.clone());
            self.comment_roots
                .entry(relation.root.identity.key())
                .or_default()
                .push(event.clone());
        }
        self.events.insert(*event.id(), event);
    }

    pub(super) fn comment_candidates(
        &self,
        id: &str,
        root_members: bool,
        queue: &mut std::collections::VecDeque<String>,
    ) {
        let coordinate = self
            .get(id)
            .and_then(|event| crate::comments::address(&event));
        for key in std::iter::once(id).chain(coordinate.as_deref()) {
            for child in self.comment_parents.get(key).into_iter().flatten() {
                if crate::comments::parent(self, &child.materialize()).as_deref() == Some(id) {
                    queue.push_back(child.id_hex());
                }
            }
            if root_members {
                for member in self.comment_roots.get(key).into_iter().flatten() {
                    if crate::comments::root(self, &member.materialize()).as_deref() == Some(id) {
                        queue.push_back(member.id_hex());
                    }
                }
            }
        }
    }

    pub(super) fn remove(&mut self, id: &str) {
        let Some(binary) = decode_id(id) else { return };
        let Some(event) = self.events.remove(&binary) else {
            return;
        };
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
        if event.kind == 7 {
            for address in event.tag_values("a").filter(|a| napplet_address(a)) {
                remove_edge(&mut self.by_comment_address, &address, &binary);
            }
        }
        if event.kind == crate::comments::KIND
            && let Some(relation) = crate::comments::relation(&event.materialize())
        {
            remove_edge(
                &mut self.comment_parents,
                &relation.parent.identity.key(),
                &binary,
            );
            remove_edge(
                &mut self.comment_roots,
                &relation.root.identity.key(),
                &binary,
            );
        }
        if let Some(seen) = self.seen_on.remove(&binary) {
            self.seen_on_bytes -= seen.capacity() * std::mem::size_of::<AtomRef>();
        }
    }
}

fn napplet_address(address: &str) -> bool {
    address.starts_with("15129:") || address.starts_with("35129:")
}

fn remove_edge(index: &mut HashMap<String, Vec<Lease>>, key: &str, id: &Id) {
    if let Some(list) = index.get_mut(key) {
        list.retain(|event| event.id() != id);
        if list.is_empty() {
            index.remove(key);
        }
    }
}
