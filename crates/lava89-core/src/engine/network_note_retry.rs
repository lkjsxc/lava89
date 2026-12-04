//! Schedule the next round without holding a relay slot during backoff.
use super::*;

impl NoteOutbox {
    pub(in crate::engine) fn due(&self, now: u64) -> Vec<NostrEvent> {
        self.entries
            .values()
            .filter(|e| {
                e.status.phase == Phase::Retrying && (now >= e.ready_at || e.ready_relay.is_some())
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
        self.entries
            .values_mut()
            .filter(|e| e.status.phase == Phase::Retrying && e.ready_at != u64::MAX)
    }

    pub(in crate::engine) fn ready_on_relay(&mut self, url: &str, now: u64) {
        for e in self.waiting().filter(|e| {
            now < e.ready_at && e.routes.iter().any(|d| d.url == url) && !e.hard.contains_key(url)
        }) {
            e.ready_relay = Some(url.to_owned());
        }
    }

    pub(in crate::engine) fn wake(&mut self, now: u64, can_dial: impl Fn(&[Destination]) -> bool) {
        for e in self.waiting().filter(|e| can_dial(&e.routes)) {
            e.ready_at = e.ready_at.min(now);
        }
    }
}
