//! A count read cut by a view switch finishes to its EOSE in the background.
//! Closed early, it leaves no held answer and the next visit re-reads the whole
//! total or bucket; finished, its EOSE becomes the count watermark. Bounded by
//! age and number, and it yields relay slots to visible reads.
use super::*;

/// Background member of a read kept only until its EOSE.
pub(super) const FINISH_MEMBER: &str = "~prefetch:finish";
/// A read this long in flight is not near its end; close it as before.
const FINISH_MS: u64 = 4_000;
const MAX_FINISHING: usize = 8;

impl Network {
    /// Keep an unwanted in-flight count read reading until its EOSE.
    /// False when it should close now.
    pub(super) fn keep_finishing(&mut self, id: &str, now: u64) -> bool {
        let finishing = self
            .requests
            .values()
            .filter(|r| r.sent && r.members.contains(FINISH_MEMBER))
            .count();
        let Some(r) = self.requests.get(id) else {
            return false;
        };
        // Visible reads come first: keep it only while the relay's slots also
        // fit every read waiting to be sent there.
        let relay = &r.relay;
        let busy = self
            .requests
            .values()
            .filter(|q| &q.relay == relay)
            .filter(|q| q.sent || (!q.complete && !q.eose && !q.members.contains(FINISH_MEMBER)))
            .map(|q| (q.sent, &q.wire_id))
            .collect::<BTreeSet<_>>()
            .len();
        let cap = self.relays.get(relay).map_or(0, |s| s.slot_cap(now));
        let Some(r) = self.requests.get_mut(id).filter(|_| busy <= cap) else {
            return false;
        };
        let already = r.members.contains(FINISH_MEMBER);
        if !(r.sent
            && !r.page_eose
            && !r.complete
            && !r.live
            && now.saturating_sub(r.sent_at) < FINISH_MS
            && (already || finishing < MAX_FINISHING)
            && (already || answered::provable_count(r)))
        {
            return false;
        }
        r.members = BTreeSet::from([FINISH_MEMBER.to_owned()]);
        r.read_slot = false;
        true
    }
}

#[cfg(test)]
#[path = "network_finish_test.rs"]
mod tests;
