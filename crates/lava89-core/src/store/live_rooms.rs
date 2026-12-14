//! Kind 1311 chat by the activity it belongs to, so a stream reads its own room however busy
//! other rooms are. Bound: one entry per retained 1311 event, removed with it; keys are the
//! canonical coordinate `lava89_nips::live::chat_activity` returns (ambiguous messages are in no room).
use super::{Lease, OrderedEvent, Store};
use lava89_nips::live;

fn room(event: &Lease) -> Option<String> {
    (event.kind == u64::from(live::CHAT))
        .then(|| live::chat_activity(&event.tags.to_vec()))
        .flatten()
}

impl Store {
    pub(super) fn index_room(&mut self, event: &Lease) {
        if let Some(room) = room(event) {
            self.by_live_room
                .entry(room)
                .or_default()
                .insert(OrderedEvent(event.clone()));
        }
    }
    pub(super) fn unindex_room(&mut self, event: &Lease) {
        let Some(room) = room(event) else { return };
        if let Some(set) = self.by_live_room.get_mut(&room) {
            set.remove(&OrderedEvent(event.clone()));
            if set.is_empty() {
                self.by_live_room.remove(&room);
            }
        }
    }
    /// One room's retained messages, newest first, tie-ordered like every feed; nothing decoded.
    pub(crate) fn room_chat<'a>(
        &'a self,
        coordinate: &str,
    ) -> impl Iterator<Item = &'a Lease> + 'a {
        self.by_live_room
            .get(coordinate)
            .into_iter()
            .flat_map(|set| set.iter().rev().map(|key| &key.0))
    }
    pub(super) fn live_room_bytes(&self) -> usize {
        super::accounting::live_rooms(&self.by_live_room)
    }
}
