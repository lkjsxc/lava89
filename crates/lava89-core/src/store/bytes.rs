//! A payload-byte bound supplements event-count limits against large notes.
use super::Store;
use lava89_protocol::NostrEvent;
pub fn event_payload_bytes(e: &NostrEvent) -> usize {
    e.id.len()
        + e.pubkey.len()
        + e.sig.len()
        + e.content.len()
        + e.tags.iter().flatten().map(String::len).sum::<usize>()
}
impl Store {
    // A new signed note must fit alongside all other protected local notes,
    // even if every ordinary pressure candidate could be reclaimed.
    pub(crate) fn fits_local_note<'a>(
        &self,
        event: &NostrEvent,
        held: impl Iterator<Item = &'a String>,
    ) -> bool {
        let mut count = 1;
        let mut bytes = event_payload_bytes(event);
        for id in held {
            if let Some(lease) = self.lease(id) {
                count += 1;
                bytes = bytes.saturating_add(lease.wire_bytes);
            }
        }
        count <= self.cap && bytes <= self.byte_cap
    }
    pub fn with_byte_cap(mut self, cap: usize) -> Self {
        self.byte_cap = cap;
        self.evict();
        self
    }
    pub(crate) fn set_persistence_overhead(&mut self, bytes: usize) {
        self.persistence_overhead = bytes;
    }
    pub fn payload_bytes(&self) -> usize {
        self.payload_bytes
    }
}
