//! Configured transports: 24 app routes, up to 64 library routes and 64 remembered URLs.
use super::*;
impl Network {
    pub fn configure(&mut self, urls: Vec<String>, now: u64) {
        self.configure_routes(urls, now, false);
    }

    // The library validates its own configured socket budget against the shared reader pool.
    pub(super) fn configure_library(&mut self, urls: Vec<String>, now: u64) {
        self.relay_order = urls;
        self.apply_routes(now, false);
    }

    fn configure_routes(&mut self, urls: Vec<String>, now: u64, hints: bool) {
        let mut seen = BTreeSet::new();
        self.relay_order = urls
            .iter()
            .filter_map(|u| normalize_relay_url(u))
            .filter(|u| seen.insert(u.clone()))
            .take(24)
            .collect();
        self.apply_routes(now, hints);
    }

    fn apply_routes(&mut self, now: u64, hints: bool) {
        let urls: BTreeSet<_> = self.relay_order.iter().cloned().collect();
        self.configured_reads = urls
            .iter()
            .map(|url| {
                let read = self.known.get(url).map_or_else(
                    || self.configured_reads.get(url).copied().unwrap_or(true),
                    |usage| usage.read,
                );
                (url.clone(), read)
            })
            .collect();
        self.deferred_relays.clear();
        let removed: Vec<_> = self
            .relays
            .keys()
            .filter(|u| {
                !hints
                    && !urls.contains(*u)
                    && !self
                        .publications
                        .values()
                        .any(|p| p.deliveries.get(*u).is_some_and(|s| s == "pending"))
            })
            .cloned()
            .collect();
        if !hints {
            for url in &removed {
                if let Some(relay) = self.relays.get_mut(url)
                    && relay.connecting
                {
                    relay.connecting = false;
                    relay.retry_at = now.saturating_add(2_000);
                }
            }
            self.remember_quality(now);
        }
        for r in removed {
            self.observe_disconnect(&r, now);
            self.effects.push(Effect::Disconnect(r.clone()));
            self.relays.remove(&r);
        }
        for url in &urls {
            // Keep 64 known URLs across account/hint changes; active routes win.
            if !self.known.contains_key(url) && self.known.len() >= 64 {
                let old = self.known.keys().find(|u| !urls.contains(*u)).cloned();
                if let Some(old) = old {
                    self.known.remove(&old);
                }
            }
            self.known
                .entry(url.clone())
                .or_insert(crate::engine::wire::RelayConfig {
                    url: url.clone(),
                    read: true,
                    write: true,
                    search: true,
                });
        }
        self.admit_configured(now);
    }
    /// Discovery/view hints add transports without becoming explicit usage policy.
    pub(in crate::engine) fn configure_hints(&mut self, urls: Vec<String>, now: u64) {
        let configured = std::mem::take(&mut self.configured_reads);
        // Hints are additive during planning; obsolete routes are released after
        // the new wants exist. Retiring an outbox here aborts its handshake and
        // causes another inspection when the same plan admits it again.
        self.configure_routes(urls, now, true);
        self.configured_reads = configured;
    }
    pub(super) fn admit_configured(&mut self, now: u64) {
        for url in self.relay_order.clone() {
            if !self.admit_reader(&url, now) {
                self.deferred_relays.insert(url);
            } else if self.deferred_relays.remove(&url) {
                self.profiles_changed = true;
            }
        }
    }

    pub(super) fn has_reader(&self, url: &str) -> bool {
        self.relays.get(url).is_some_and(|r| !r.publish_only)
    }

    pub(in crate::engine) fn admit_reader(&mut self, url: &str, now: u64) -> bool {
        if self.has_reader(url) {
            return true;
        }
        if self.relays.values().filter(|r| !r.publish_only).count() >= 64 {
            return false;
        }
        if let Some(relay) = self.relays.get_mut(url) {
            relay.publish_only = false;
        } else {
            self.relays.insert(
                url.to_owned(),
                Relay {
                    retry_at: now,
                    max_reqs: 4,
                    max_limit: 200,
                    ..Default::default()
                },
            );
            self.apply_quality(url, now);
        }
        self.inspect_reader(url, now);
        true
    }
}
