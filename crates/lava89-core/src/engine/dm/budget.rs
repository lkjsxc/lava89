//! Estimated retained bytes, independent of Rust pointer width and the allocator.
use super::{Inbox, Message};
use serde_json::Value;

const MIB: usize = 1024 * 1024;
// Two normal 100-row windows of 16 KiB text plus its parsed copy fit the floor.
// The ceiling is below the measured native footprint of 8000 short DMs.
const FLOOR: usize = 8 * MIB;
const CEILING: usize = 12 * MIB;

impl Inbox {
    /// The first usable page hint applies to the whole Worker. Later clients cannot
    /// multiply the budget or force eviction by repeatedly changing their hints.
    pub fn observe_memory(&mut self, gib: Option<f64>) {
        if let Some(gib) = gib.filter(|n| n.is_finite() && *n > 0.0) {
            self.byte_budget
                .get_or_insert(((gib * (2 * MIB) as f64) as usize).clamp(FLOOR, CEILING));
        }
    }

    pub(super) fn budget(&self) -> usize {
        self.byte_budget.unwrap_or(FLOOR)
    }
}

impl Message {
    pub(super) fn charge(&self, account: &str) -> usize {
        // Message and key slots plus B-tree slack. Account and ID also live in the key.
        768 + account.len()
            + 2 * self.id.len()
            + self.conversation.len()
            + self.author.len()
            + self
                .participants
                .iter()
                .map(|s| 24 + s.len())
                .sum::<usize>()
            + self.text.len()
            + self.reply_to.as_ref().map_or(0, String::len)
            + self.subject.as_ref().map_or(0, String::len)
            + self
                .segments
                .iter()
                .flatten()
                .map(segment_bytes)
                .sum::<usize>()
            + self
                .reply
                .as_ref()
                .map_or(0, |r| r.id.len() + r.author.len() + r.excerpt.len())
    }
}

// Include the parsed copy, repeated emoji URLs and any nested reference decoration.
// A small serde_json object alone reserves a B-tree node even for plain text.
fn segment_bytes(value: &Value) -> usize {
    32 + match value {
        Value::String(s) => s.len(),
        Value::Array(a) => a.iter().map(segment_bytes).sum(),
        Value::Object(o) => {
            640 + o
                .iter()
                .map(|(k, v)| 24 + k.len() + segment_bytes(v))
                .sum::<usize>()
        }
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_valid_device_hint_scales_once_per_worker() {
        for (hint, expected) in [(0.5, 8), (5.0, 10), (32.0, 12)] {
            let mut inbox = Inbox::default();
            for invalid in [
                None,
                Some(f64::NAN),
                Some(f64::INFINITY),
                Some(0.0),
                Some(-1.0),
            ] {
                inbox.observe_memory(invalid);
                assert_eq!(inbox.budget(), FLOOR);
            }
            inbox.observe_memory(Some(hint));
            inbox.observe_memory(Some(6.0));
            inbox.observe_memory(Some(1.0));
            assert_eq!(inbox.budget(), expected * MIB);
        }
    }
}
