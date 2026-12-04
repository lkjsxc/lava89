//! A bounded per-engine NIP-11 cache survives ephemeral reader admission.
//! In-flight work is reserved before emitting the effect. Failed inspections
//! rest for ten minutes; successful documents are reused for one hour.
use super::*;
use crate::engine::relay_browse::InfoState;

const LIMIT: usize = 128;
const PENDING_MS: u64 = 30_000;
const FAILURE_MS: u64 = 600_000;
const SUCCESS_MS: u64 = 3_600_000;

#[derive(Clone)]
enum Answer {
    Pending,
    Missing,
    Ready(String),
}
#[derive(Clone)]
struct Entry {
    until: u64,
    answer: Answer,
}
#[derive(Default)]
pub(super) struct Cache {
    entries: BTreeMap<String, Entry>,
}
impl Network {
    /// Browser app policy, set once before admission. Native library callers
    /// and plain HTTP loopback hosts keep both supported schemes.
    pub fn set_secure_transport_only(&mut self, secure: bool) {
        self.secure_transport_only = secure;
    }

    pub(in crate::engine) fn transport_blocked(&self, url: &str) -> bool {
        self.secure_transport_only && url.starts_with("ws:")
    }

    pub(super) fn inspect_reader(&mut self, url: &str, now: u64) {
        if self.transport_blocked(url) {
            if let Some(relay) = self.relays.get_mut(url) {
                relay.info = InfoState::Missing;
                relay.last_error = Some("insecure-relay-url".into());
            }
            return;
        }
        if let Some(entry) = self.information.entries.get(url).filter(|e| now < e.until) {
            match entry.answer.clone() {
                Answer::Pending => {}
                Answer::Missing => self.record_information(url, None),
                Answer::Ready(body) => {
                    if let Ok(info) = lava89_nips::metadata::RelayInformation::parse(&body, 65_536)
                    {
                        self.apply_information(url, &info);
                    }
                }
            }
            return;
        }
        if !self.reserve_information(url, now) {
            return;
        }
        self.effects.push(Effect::Inspect(url.to_owned()));
    }

    fn reserve_information(&mut self, url: &str, now: u64) -> bool {
        let entries = &mut self.information.entries;
        if !entries.contains_key(url) && entries.len() == LIMIT {
            // Never evict an in-flight request merely to start another one.
            let victim = entries
                .iter()
                .filter(|(_, entry)| !matches!(entry.answer, Answer::Pending) || now >= entry.until)
                .min_by_key(|(_, entry)| entry.until)
                .map(|(url, _)| url.clone());
            let Some(victim) = victim else { return false };
            entries.remove(&victim);
        }
        entries.insert(
            url.to_owned(),
            Entry {
                until: now.saturating_add(PENDING_MS),
                answer: Answer::Pending,
            },
        );
        true
    }

    pub(in crate::engine) fn cache_information(&mut self, relay: &str, body: Option<&str>) {
        // Stale responses after eviction must not allocate unbounded entries.
        if let Some(entry) = self.information.entries.get_mut(relay) {
            entry.until = self.now.saturating_add(if body.is_some() {
                SUCCESS_MS
            } else {
                FAILURE_MS
            });
            entry.answer = body.map_or(Answer::Missing, |body| Answer::Ready(body.to_owned()));
        }
    }

    pub(in crate::engine) fn relay_information_unavailable(&mut self, relay: &str) {
        self.cache_information(relay, None);
        self.record_information(relay, None);
    }
}
#[cfg(test)]
#[path = "network_information_cache_test.rs"]
mod tests;
