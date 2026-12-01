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
