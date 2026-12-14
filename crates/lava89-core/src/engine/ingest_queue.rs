//! Keep the shared byte charge and ID index exact on every removal path.
use super::*;

impl QueuedEvent {
    pub(in crate::engine) fn diagnostic(&self) -> bool {
        self.wire
            .as_deref()
            .is_some_and(|wire| wire.starts_with("fc-"))
    }
}

impl Engine {
    // All lanes, including pressure recovery, release the candidate before verification.
    pub(in crate::engine) fn dequeue(&mut self, index: usize) -> Option<QueuedEvent> {
        let entry = self.queue.remove(index)?;
        let id = decode_id(&entry.event.id);
        if let std::collections::hash_map::Entry::Occupied(mut count) = self.queued_ids.entry(id) {
            *count.get_mut() -= 1;
            if *count.get() == 0 {
                count.remove();
            }
        }
        self.queue_bytes -= entry.bytes;
        Some(entry)
    }
}
