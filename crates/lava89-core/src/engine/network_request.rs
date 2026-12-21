//! Scheduler state for a single relay selector and its current wire generation.
use super::*;
use sha2::{Digest, Sha256};
#[derive(Default)]
pub(in crate::engine) struct Request {
    pub relay: String,
    pub wire_id: String,
    pub purpose: &'static str,
    pub priority: u8,
    pub weight: u64,
    pub filter: NostrFilter,
    pub page_filter: NostrFilter, // Logical union, independent of the route cursor.
    pub(super) shard: Option<Shard>,
    pub cached_until: Option<u64>, // Inclusive background repair boundary, never exhaustion proof.
    pub members: BTreeSet<String>,
    pub role: &'static str,
    pub read_slot: bool, // Owns an ordinary reader slot; recovery routes remain separate.
    pub verification_retry: bool, // Local queue loss: replay this span after backlog drains.
    pub sent: bool,
    pub eose: bool,
    pub page_eose: bool, // Historical completion survives live resubscription.
    pub page_answered_at: Option<u64>, // EOSE after queued deliveries have been checked.
    pub deadline: u64,
    pub initial_deadline: u64, // Count deferral ends even if the page keeps retrying.
    pub last_event: Option<u64>,
    pub sent_at: u64,
    pub first_attempt: bool, // An interrupted finite page gets its next attempt to finish.
    pub fair_until: u64,     // Bounded first-page admission grant, never a live rotation lease.
    pub created_at: u64,
    pub first_event_at: Option<u64>,
    pub last_rx: u64,
    pub complete: bool,
    pub(super) auth_failure: Option<Box<auth::Failure>>,
    pub live: bool,
    pub union_safe: bool, // Only public, independently revocable view wants may share live envelopes.
    pub list_watch: bool, // Visible TheirHome watch, even when shared with account discovery.
    pub asked: bool,
    pub ready_at: u64,
    pub received: PageFrontier, // Wire limit (<= 200) unless this is a synthetic merged count.
    pub page_limit: usize,
    pub(super) time_pages: Option<time_window::TimePages>,
    pub oldest: Option<u64>,
    pub retry_delay: u64,
    /// Until then an answered background watch takes only a free slot.
    pub rotate_at: u64,
    /// Last live EOSE in ms that delivered no row and left no check queued.
    /// A watch that took turns resumes from it instead of re-reading its history.
    pub live_answered_at: Option<u64>,
    /// The current wire delivered a matching raw row, verified or not.
    pub wire_rows: bool,
}

impl Request {
    pub(super) fn closed(&mut self, reason: &str, now: u64, split: bool) {
        self.deadline = now;
        self.sent = false;
        self.eose = false;
        let limited = capacity::read_rate_limited(reason);
        let denied = matches!(
            reason.split(':').next(),
            Some("blocked" | "invalid" | "restricted" | "pow" | "unsupported")
        );
        self.complete = !split && !limited && (!self.live || denied);
        self.ready_at = if self.complete || split {
            now
        } else if limited {
            now.saturating_add(30_000)
        } else {
            // As with a timeout, the first page has failed. Let the planner
            // replace this reader even while its live watch can retry.
            self.initial_deadline = self.initial_deadline.min(now);
            let delay = self.retry_delay.max(1_000);
            self.retry_delay = delay.saturating_mul(2).min(30_000);
            now.saturating_add(delay)
        };
    }

    /// EOSE on the current wire. Only an empty, fully checked live answer is a
    /// resume point: a row still queued for its check may never be held.
    pub(super) fn answered(&mut self, now: u64, verifying: bool) {
        self.eose = true;
        if !self.page_eose {
            self.page_answered_at = (!verifying).then_some(now);
        }
        self.page_eose = true;
        self.last_rx = now;
        self.live_answered_at = (self.live && !verifying && !self.wire_rows).then_some(now);
    }

    /// Where a live watch that already reached EOSE resumes: after its newest
    /// row, or (deletion watches only) after an empty, fully checked answer,
    /// with slack for late publishers. Feed heads and counts keep the row
    /// rule: their answers are page records, and a since above the newest held
    /// row would leave the restart repair without a covering record.
    pub(super) fn resume_since(&self) -> Option<u64> {
        if !(self.live && self.page_eose) {
            return None;
        }
        // Gift-wrap timestamps are randomized over the preceding two days.
        let wrap = self
            .filter
            .kinds
            .as_ref()
            .is_some_and(|ks| ks.contains(&1059));
        let seen = self
            .last_event
            .map(|at| at.saturating_sub(if wrap { 172_802 } else { 2 }));
        let answered = self
            .live_answered_at
            .filter(|_| self.purpose != "library" && self.filter.kinds.as_deref() == Some(&[5]))
            .map(|ms| (ms / 1000).saturating_sub(if wrap { 172_802 } else { 120 }));
        seen.max(answered).filter(|at| *at > 0)
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Shard {
    pub authors: Vec<String>,
    pub fallback: bool,
}
impl Shard {
    pub(super) fn apply(&self, filter: &NostrFilter) -> NostrFilter {
        let mut filter = filter.clone();
        filter.authors = Some(self.authors.clone());
        filter
    }
    pub(super) fn key(&self, filter: &NostrFilter) -> String {
        let mut selector = Sha256::new();
        for author in &self.authors {
            selector.update(author);
            selector.update([0]);
        }
        format!(
            "{}:following:{}:{:x}",
            want_key::key(filter),
            self.fallback,
            selector.finalize()
        )
    }
}

// Ephemeral routing annotations, at most eight per visible logical page.
#[derive(Clone)]
pub(super) struct PlannedShard {
    pub selector: Shard,
    // A new fallback owes the original high edge of the interrupted shard.
    pub repair_until: Option<Option<u64>>,
}
pub(super) type Shards = BTreeMap<(String, String), PlannedShard>;
