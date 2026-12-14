//! Schedule the next round without holding a relay slot during backoff.
use super::*;

impl Entry {
    pub(super) fn waiting_to_retry(&self) -> bool {
        self.status.phase == Phase::Retrying && self.ready_at != u64::MAX
    }
}

pub(super) fn delay(id: &str, attempts: u32) -> u64 {
    let jitter = u64::from_str_radix(&id[..4], 16).unwrap_or(0) % 501;
    (2_000 << attempts.saturating_sub(1).min(5)).min(59_500) + jitter
}

impl NoteOutbox {
    pub(in crate::engine) fn due(&self, now: u64) -> Vec<NostrEvent> {
        self.entries
            .values()
            .filter(|e| {
                e.status.phase == Phase::Retrying
                    && (e.retry_from.is_none() || e.checkpoint <= self.committed)
                    && self.owns_delivery(&e.status.id)
                    && (now >= e.ready_at || e.ready_relay.is_some())
            })
            .filter_map(|e| e.event.clone())
            .collect()
    }

    pub(in crate::engine) fn retry_routes(
        &mut self,
        id: &str,
        mut routes: Vec<Destination>,
        blocked: &BTreeSet<String>,
        recovered: Option<&str>,
    ) -> Vec<Destination> {
        let Some(e) = self.entries.get_mut(id) else {
            return vec![];
        };
        if (e.restored && !e.routes.is_empty()) || routes.iter().all(|d| d.state != "pending") {
            routes.clone_from(&e.routes);
        }
        routes.retain(|d| {
            !blocked.contains(&d.url) && !e.hard.contains_key(&d.url) && d.state == "pending"
        });
        if let Some(relay) = recovered {
            routes.retain(|d| d.url == relay);
            if routes.is_empty() {
                return routes;
            }
        } else if !routes.is_empty() {
            e.routes.clone_from(&routes);
        }
        e.restored = false;
        e.ready_at = u64::MAX;
        e.status.attempts = e.status.attempts.saturating_add(1);
        self.revision += 1;
        e.dirty = self.revision;
        routes
    }

    pub(in crate::engine) fn take_ready_relay(&mut self, id: &str, now: u64) -> Option<String> {
        let e = self.entries.get_mut(id)?;
        e.ready_relay.take().filter(|_| now < e.ready_at)
    }

    fn waiting(&mut self) -> impl Iterator<Item = &mut Entry> {
        self.entries.values_mut().filter(|e| e.waiting_to_retry())
    }

    pub(in crate::engine) fn ready_on_relay(&mut self, url: &str, now: u64) {
        for e in self.waiting().filter(|e| {
            now < e.ready_at && e.routes.iter().any(|d| d.url == url) && !e.hard.contains_key(url)
        }) {
            e.ready_relay = Some(url.to_owned());
        }
    }

    pub(in crate::engine) fn retry_key(&mut self, account: &str, key: &str, now: u64) {
        if let Some(entry) = self
            .waiting()
            .find(|entry| entry.account == account && entry.status.key == key)
        {
            entry.ready_at = entry.ready_at.min(now);
            return;
        }
        let Some(id) = self.entries.values().find_map(|entry| {
            let event = entry.refused_event.as_ref()?;
            (entry.account == account && entry.status.key == key && self.admit(event))
                .then(|| event.id.clone())
        }) else {
            return;
        };
        let Some(entry) = self.entries.get_mut(&id) else {
            return;
        };
        self.revision += 1;
        entry.event = entry.refused_event.take();
        entry.bytes = entry.event.as_ref().map_or(0, encoded_len);
        entry.status.phase = Phase::Retrying;
        entry.ready_at = now;
        entry.retry_from = Some(entry.changed);
        entry.changed = now;
        entry.dirty = self.revision;
        entry.checkpoint = self.revision;
    }

    pub(in crate::engine) fn wake(&mut self, now: u64, can_dial: impl Fn(&[Destination]) -> bool) {
        for e in self.waiting().filter(|e| can_dial(&e.routes)) {
            e.ready_at = e.ready_at.min(now);
        }
    }
}

pub(super) fn permanent(delivery: &Delivery) -> Option<&str> {
    (delivery.state == "rejected").then_some(())?;
    let (prefix, _) = delivery.message.as_deref()?.split_once(':')?;
    matches!(prefix, "invalid" | "blocked" | "pow" | "restricted").then_some(prefix)
}

#[cfg(test)]
mod tests {
    use super::super::tests::{KEY, RELAY, note, route};
    use super::*;

    const SECOND_KEY: &str = "f357a321-11f1-4f81-8ba1-ed44295a04b4";

    #[test]
    fn manual_wake_isolates_identical_keys_by_account() -> Result<(), &'static str> {
        let mut queue = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        let mut pair = [note()?, note()?];
        pair.sort_by(|a, b| a.id.cmp(&b.id));
        let timeout = [Delivery {
            relay: RELAY.into(),
            state: "timeout".into(),
            message: None,
        }];
        for event in &pair {
            queue.stage(event, Some(KEY.into()), &[route(RELAY)], 1);
            queue.finished(&event.id, &timeout, &timeout, false, 2);
        }
        queue.retry_key(&pair[1].pubkey, KEY, 3);
        let due = queue.due(3);
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].id, pair[1].id);
        assert_eq!(
            queue.discard(&pair[1].pubkey, KEY, 4),
            Some(pair[1].id.clone())
        );
        assert!(queue.pending(&pair[0].id));
        Ok(())
    }

    #[test]
    fn manual_wake_advances_only_its_note_and_cannot_restart_an_active_retry()
    -> Result<(), &'static str> {
        let mut queue = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        let first = note()?;
        let other = note()?;
        let timeout = [Delivery {
            relay: RELAY.into(),
            state: "timeout".into(),
            message: None,
        }];
        for (event, key) in [(&first, KEY), (&other, SECOND_KEY)] {
            queue.stage(event, Some(key.into()), &[route(RELAY)], 1);
            queue.finished(&event.id, &timeout, &timeout, false, 2);
            assert!(queue.statuses(&[key.into()])[0].retry_ready);
        }
        queue.retry_key(&first.pubkey, KEY, 3);
        let due = queue.due(3);
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].id, first.id);
        queue.retry_routes(&first.id, vec![route(RELAY)], &BTreeSet::new(), None);
        queue.retry_key(&first.pubkey, KEY, 4);
        assert!(!queue.statuses(&[KEY.into()])[0].retry_ready);
        assert!(queue.due(4).is_empty());
        Ok(())
    }

    #[test]
    fn same_second_manual_retry_replaces_only_an_older_refusal() -> Result<(), &'static str> {
        let mut queue = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        let event = note()?;
        queue.stage(&event, Some(KEY.into()), &[route(RELAY)], 1);
        let stale = queue.snapshot().ok_or("initial checkpoint")?.rows;
        let refused = [Delivery {
            relay: RELAY.into(),
            state: "rejected".into(),
            message: Some("blocked: fixture".into()),
        }];
        queue.finished(&event.id, &refused, &refused, false, 2);
        let settled = queue.snapshot().ok_or("refused checkpoint")?.rows;
        queue.stage(&event, Some(SECOND_KEY.into()), &[route(RELAY)], 3);
        let new = queue.snapshot().ok_or("retry checkpoint")?.rows;
        let stale_merge = merge(Some(&settled[0].1), &stale[0].1).ok_or("stale merge")?;
        assert_eq!(stale_merge.settled.len(), 1);
        let retry = merge(Some(&settled[0].1), &new[0].1).ok_or("retry merge")?;
        assert!(retry.settled.is_empty());
        assert!(queue.restore(&event.pubkey, &retry.raw));
        assert!(queue.pending(&event.id));
        Ok(())
    }

    #[test]
    fn manual_retry_after_refusal_reuses_the_signed_body_after_reload() -> Result<(), &'static str>
    {
        let event = note()?;
        let mut queue = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        queue.stage(&event, Some(KEY.into()), &[route(RELAY)], 1);
        let refused = [Delivery {
            relay: RELAY.into(),
            state: "rejected".into(),
            message: Some("blocked: fixture".into()),
        }];
        queue.finished(&event.id, &refused, &refused, false, 2);
        let terminal = queue.snapshot().ok_or("refused checkpoint")?;
        let mut restored = NoteOutbox {
            enabled: true,
            ..Default::default()
        };
        assert!(restored.restore(&event.pubkey, &terminal.rows[0].1));
        assert!(restored.statuses(&[KEY.into()])[0].retry_ready);
        assert!(restored.due(3).is_empty());
        restored.retry_key(&event.pubkey, KEY, 4);
        restored.retry_key(&event.pubkey, KEY, 4);
        assert!(restored.due(4).is_empty());
        let retry = restored.snapshot().ok_or("retry checkpoint")?;
        let merged = merge(Some(&terminal.rows[0].1), &retry.rows[0].1).ok_or("merge retry")?;
        assert!(merged.settled.is_empty());
        restored.committed(retry.revision);
        let due = restored.due(4);
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].id, event.id);
        assert_eq!(due[0].sig, event.sig);
        Ok(())
    }
}
