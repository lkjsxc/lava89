//! The closed relays one Follow care press opens, and lets go when it ends.
use super::*;
use crate::store::Store;

const DIALS: usize = 12;

impl Network {
    /// Closed relays a press may dial: the usual public ones first, since a wiped list
    /// names nobody, then those that most of the people in the list write to.
    fn care_dials(
        &self,
        usual: &[String],
        people: impl Iterator<Item = String>,
        store: &Store,
        room: usize,
    ) -> Vec<String> {
        let mut writers: BTreeMap<String, usize> = BTreeMap::new();
        for person in people.take(6000) {
            let Some(list) = outbox::relay_routes(store, &self.route_cache, &person) else {
                continue;
            };
            for (url, _, _) in list.iter().filter(|(_, _, write)| *write) {
                if writers.len() < 256 || writers.contains_key(url) {
                    *writers.entry(url.clone()).or_default() += 1;
                }
            }
        }
        let mut ranked: Vec<_> = writers.into_iter().collect();
        ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let mut seen = BTreeSet::new();
        usual
            .iter()
            .cloned()
            .chain(ranked.into_iter().map(|(url, _)| url))
            .filter(|url| {
                seen.insert(url.clone())
                    && self.care_outside(url)
                    && !self
                        .relays
                        .get(url)
                        .is_some_and(|r| r.online && !r.publish_only)
            })
            .take(room)
            .collect()
    }

    /// One connection attempt each now, whatever backoff an earlier failure left.
    pub(in crate::engine) fn care_dial(
        &mut self,
        usual: &[String],
        people: impl Iterator<Item = String>,
        store: &Store,
        room: usize,
        now: u64,
    ) -> Vec<String> {
        let mut urls = self.care_dials(usual, people, store, room.min(DIALS));
        urls.retain(|url| {
            let admitted = self.admit_reader(url, now);
            publish_slots::reconnect_now(&mut self.relays, url, now);
            admitted
        });
        urls
    }

    /// The attempt is still waiting: not failed into a later retry.
    pub(in crate::engine) fn care_dialing(&self, url: &str, now: u64) -> bool {
        self.relays
            .get(url)
            .is_some_and(|r| !r.online && (r.connecting || now >= r.retry_at))
    }

    /// A press keeps the sockets it still waits on, and only those.
    pub(super) fn care_wanted(&self, url: &str) -> bool {
        self.care.as_ref().is_some_and(|p| p.waits_on(url))
    }
}
