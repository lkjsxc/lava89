use super::*;
use crate::{
    engine::ingest::{MAX_VERIFY_QUEUE, MAX_VERIFY_QUEUE_BYTES, QueuedEvent},
    store::follow_recovery::MAX_LIST_BYTES,
};
use lava89_protocol::NostrEvent;

impl Network {
    pub(in crate::engine) fn taint_care(&mut self, relay: &str, reason: Reason) {
        if let Some(p) = self.care.as_mut()
            && let Some(a) = p
                .attempts
                .iter_mut()
                .find(|a| a.relay == relay && a.receiving())
        {
            a.issue.get_or_insert(reason);
        }
    }

    fn care_attempt(&mut self, relay: &str, wire: &str, now: u64) -> Option<&mut Attempt> {
        let p = self.care.as_mut()?;
        if now >= p.deadline() {
            return None;
        }
        p.attempts
            .iter_mut()
            .find(|a| a.receiving() && a.relay == relay && a.wire == wire)
    }

    pub(in crate::engine) fn end_care(
        &mut self,
        relay: &str,
        wire: &str,
        reason: Option<Reason>,
        now: u64,
    ) -> bool {
        let Some(a) = self.care_attempt(relay, wire, now) else {
            return false;
        };
        a.ended = true;
        a.issue = a.issue.or(reason);
        true
    }

    pub(in crate::engine) fn admit_care(
        &mut self,
        relay: &str,
        wire: &str,
        e: &NostrEvent,
        now: u64,
    ) -> bool {
        let matches = self
            .care
            .as_ref()
            .is_some_and(|p| e.kind == 3 && e.pubkey == p.account);
        let Some(a) = self.care_attempt(relay, wire, now) else {
            return false;
        };
        if a.rows == 2 {
            a.issue.get_or_insert(Reason::ExcessRows);
            return false;
        }
        a.rows += 1;
        if !matches {
            a.issue.get_or_insert(Reason::Malformed);
            return false;
        }
        if e.tags.len() > 4096
            || crate::store::event_payload_bytes(e) > MAX_LIST_BYTES
            || serde_json::to_vec(e)
                .ok()
                .is_none_or(|v| v.len() > MAX_LIST_BYTES)
        {
            a.issue.get_or_insert(Reason::Oversize);
            return false;
        }
        true
    }

    pub(in crate::engine) fn care_verified(
        &mut self,
        store: &Store,
        sequence: u64,
        event: &NostrEvent,
        valid: bool,
        now: u64,
    ) {
        let Some(p) = self.care.as_mut() else { return };
        if now >= p.deadline() {
            return;
        }
        for index in 0..p.attempts.len() {
            if let Some(at) = p.attempts[index]
                .pending
                .iter()
                .position(|(seq, _)| *seq == sequence)
            {
                let (_, received) = p.attempts[index].pending.remove(at);
                p.observe(store, index, event, valid, received, now);
            }
        }
    }
}

impl Probe {
    fn observe(
        &mut self,
        store: &Store,
        index: usize,
        event: &NostrEvent,
        valid: bool,
        received: u64,
        now: u64,
    ) {
        let result = if valid {
            Candidate::verified(event, &self.account, self.owner.as_of / 1000).map_err(Reason::from)
        } else {
            Err(Reason::InvalidSignature)
        };
        let mut list = match result {
            Ok(list) if list.allowed(store, &self.account, now / 1000) => list,
            result => {
                self.attempts[index]
                    .issue
                    .get_or_insert(result.err().unwrap_or(Reason::DeletedOrExpired));
                return;
            }
        };
        let seen = &mut self.attempts[index].seen;
        if !seen.iter().any(|s| s.id == list.id) {
            seen.push(list.stamp());
        }
        if let Some((shared, _)) = self
            .attempts
            .iter()
            .filter_map(|a| a.best.as_ref())
            .find(|(c, _)| c.id == list.id)
        {
            list.members = shared.members.clone();
        }
        let a = &mut self.attempts[index];
        if let Some((old, _)) = &a.best {
            if old.id == list.id {
                return;
            }
            a.issue.get_or_insert(Reason::ExcessRows);
        }
        a.verified += 1;
        if a.best.as_ref().is_none_or(|(old, _)| {
            list.created_at > old.created_at
                || list.created_at == old.created_at && list.id < old.id
        }) {
            a.best = Some((list, received));
        }
    }
}

impl Engine {
    pub(in crate::engine) fn enqueue_care(
        &mut self,
        relay: String,
        wire: String,
        event: NostrEvent,
    ) {
        let now = self.network.now;
        let Some(p) = self.network.care.as_mut() else {
            return;
        };
        let Some(index) = p
            .attempts
            .iter()
            .position(|a| a.receiving() && a.relay == relay && a.wire == wire)
        else {
            return;
        };
        let id = crate::store::compact::decode_id(&event.id);
        if id
            .and_then(|id| self.store.lease_by_id(id))
            .is_some_and(|known| known.matches(&event))
        {
            p.observe(&self.store, index, &event, true, now, now);
            return;
        }
        let a = &mut p.attempts[index];
        if self.queued_ids.contains_key(&id)
            && let Some(q) = self.queue.iter().find(|q| q.event == event)
        {
            if !a.pending.iter().any(|(seq, _)| *seq == q.sequence) {
                a.pending.push((q.sequence, now));
            }
            return;
        }
        // Charge the expanded tag arrays too: a small JSON row can otherwise
        // hide thousands of empty strings. No raw payload survives verification.
        let bytes = std::mem::size_of::<QueuedEvent>()
            + event.id.capacity()
            + event.pubkey.capacity()
            + event.sig.capacity()
            + event.content.capacity()
            + event.tags.capacity() * std::mem::size_of::<Vec<String>>()
            + event
                .tags
                .iter()
                .map(|t| {
                    t.capacity() * std::mem::size_of::<String>()
                        + t.iter().map(String::capacity).sum::<usize>()
                })
                .sum::<usize>();
        let scratch: usize = self
            .queue
            .iter()
            .filter(|q| q.diagnostic())
            .map(|q| q.bytes)
            .sum();
        if scratch + bytes > 1024 * 1024
            || self.queue.len() >= MAX_VERIFY_QUEUE
            || self.queue_bytes.saturating_add(bytes) > MAX_VERIFY_QUEUE_BYTES
            || self.delivery_sequence >= u64::MAX - 1
        {
            a.issue.get_or_insert(Reason::QueueLoss);
            return;
        }
        self.delivery_sequence += 1;
        let sequence = self.delivery_sequence;
        a.pending.push((sequence, now));
        *self.queued_ids.entry(id).or_default() += 1;
        self.queue_bytes += bytes;
        self.queue.push_back(QueuedEvent {
            relay,
            event,
            wire: Some(wire),
            live: false,
            sequence,
            copies: vec![],
            bytes,
            observation: None,
        });
    }
}
