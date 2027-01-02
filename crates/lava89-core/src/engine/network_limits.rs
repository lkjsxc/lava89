//! NIP-11 constraints, observed failures and bounded usefulness statistics.
use super::network::*;
use serde_json::Value;
impl Network {
    pub fn relay_information(&mut self, relay: &str, json: &str) {
        let Ok(info) = lava89_nips::metadata::RelayInformation::parse(json, 65536) else {
            return self.relay_information_unavailable(relay);
        };
        self.cache_information(relay, Some(json));
        self.apply_information(relay, &info);
    }
    pub(super) fn apply_information(
        &mut self,
        relay: &str,
        info: &lava89_nips::metadata::RelayInformation,
    ) {
        self.record_information(relay, Some(info));
        let limits = info.limitation.as_ref();
        let setting = |key| limits.and_then(|limits| limits.get(key));
        if setting("auth_required").and_then(Value::as_bool) == Some(true) {
            self.mark_auth_required(relay);
        }
        if let Some(r) = self.relays.get_mut(relay) {
            // NIP-01 advertises multi-filter REQ support. Try only two when no
            // tighter NIP-11 limit is given; CLOSED falls back to single filters.
            if info.supports(1) && r.max_filters <= 1 && !r.single_filters {
                r.max_filters = 2;
            }
            if let Some(limit) = setting("max_subscriptions").and_then(Value::as_u64) {
                r.max_reqs = (limit as usize).clamp(1, 4);
            }
            if let Some(limit) = setting("max_limit").and_then(Value::as_u64) {
                r.max_limit = limit.clamp(1, 200);
            }
            if let Some(limit) = setting("max_filters").and_then(Value::as_u64) {
                r.max_filters = limit.clamp(1, 8) as usize;
            }
            if r.single_filters {
                r.max_filters = 1;
            }
            r.nip11 = true;
        }
    }
}
impl Network {
    fn id_reads<'a>(&'a self, id: &'a str) -> impl Iterator<Item = &'a Request> {
        self.requests.values().filter(move |r| {
            r.filter
                .ids
                .as_ref()
                .is_some_and(|ids| ids.iter().any(|key| key == id))
        })
    }
    /// Display-only lookups settle once every route answered or stopped.
    pub(in crate::engine) fn lookup_settled(&self, id: &str) -> bool {
        let mut reads = self.id_reads(id).peekable();
        reads.peek().is_some() && reads.all(|r| r.complete || r.eose)
    }
    pub fn lookup_failed(&self, id: &str) -> bool {
        let mut reads = self.id_reads(id).peekable();
        reads.peek().is_some() && reads.all(|r| r.complete && !r.eose)
    }
    pub fn lookup_complete(&self, id: &str) -> bool {
        let mut reads = self.id_reads(id).peekable();
        reads.peek().is_some() && reads.all(|r| r.asked && r.eose)
    }
}
impl Network {
    pub fn request_progress(&self, sub: &str) -> (usize, usize) {
        let requests: Vec<_> = self
            .requests
            .values()
            .filter(|r| r.members.contains(sub))
            .collect();
        let asked = requests
            .iter()
            .filter(|r| r.asked)
            .map(|r| &r.relay)
            .collect::<std::collections::BTreeSet<_>>()
            .len();
        let answered = requests
            .iter()
            .filter(|r| r.asked && (r.page_eose || r.eose || r.last_event.is_some()))
            .map(|r| &r.relay)
            .collect::<std::collections::BTreeSet<_>>()
            .len();
        (asked, answered)
    }
}

impl Network {
    pub fn page_exhausted(&self, filter: &lava89_protocol::NostrFilter) -> bool {
        let filter = crate::engine::filter_identity::canonical(filter.clone());
        let requests: Vec<_> = self
            .requests
            .values()
            .filter(|r| r.owns_time(None) && r.page_filter == filter)
            .collect();
        !requests.is_empty()
            && requests.iter().all(|r| {
                r.answered_page() && r.received.len() < r.page_limit && self.owed_below(r).is_none()
            })
    }
    /// The shallowest full relay page advances without skipping another relay's tail.
    pub fn page_cursor(&self, filter: &lava89_protocol::NostrFilter) -> Option<u64> {
        let filter = crate::engine::filter_identity::canonical(filter.clone());
        self.requests
            .values()
            .filter(|r| r.page_filter == filter && r.answered_page() && !r.shard_frontier_stalled())
            .filter_map(|r| {
                if r.received.len() >= r.page_limit {
                    r.oldest
                } else {
                    self.owed_below(r)
                }
            })
            .max()
    }
}

impl Network {
    /// Only an untruncated, successful owner-list lookup proves absence.
    pub fn list_loaded(&self, store: &crate::store::Store, account: &str, kind: u64) -> bool {
        let requests: Vec<_> = self
            .requests
            .values()
            .filter(|r| {
                r.filter
                    .authors
                    .as_ref()
                    .is_some_and(|authors| authors.iter().any(|a| a == account))
                    && r.filter.kinds.as_ref().is_some_and(|ks| ks.contains(&kind))
                    && r.filter.ids.is_none()
                    && r.filter.tags.is_empty()
                    && r.filter.since.is_none()
                    && r.filter.until.is_none()
                    && r.filter.search.is_none()
            })
            .collect();
        !self.verifying
            && !requests.is_empty()
            && requests.iter().all(|r| {
                r.asked
                    // Live inbox/joined-list rotation keeps completed absence evidence.
                    && (r.eose || (matches!(kind, 10001 | 10005 | 10050) && r.page_eose))
                    && r.received.len() < r.page_limit
                    && r.received.iter().all(|id| {
                        store
                            .get(id)
                            .is_some_and(|e| e.kind != kind || e.pubkey != account)
                    })
            })
    }
}

impl Network {
    /// Termination allows fallback, even when a lookup failed or was truncated.
    pub fn profile_finished(&self, author: &str, relays: &[String]) -> bool {
        if self.verifying {
            return false;
        }
        let rs: Vec<_> = self
            .requests
            .values()
            .filter(|r| {
                (relays.is_empty() || relays.contains(&r.relay))
                    && r.filter.kinds.as_deref() == Some(&[0])
                    && r.filter
                        .authors
                        .as_ref()
                        .is_some_and(|a| a.iter().any(|a| a == author))
            })
            .collect();
        !rs.is_empty() && rs.iter().all(|r| r.asked && (r.eose || r.complete))
    }
}

impl Network {
    /// Only successful, untruncated profile lookups can establish absence.
    pub fn profile_absent(&self, author: &str) -> bool {
        self.profile_finished(author, &[])
            && self
                .requests
                .values()
                .filter(|r| {
                    r.filter.kinds.as_deref() == Some(&[0])
                        && r.filter
                            .authors
                            .as_ref()
                            .is_some_and(|a| a.iter().any(|a| a == author))
                })
                .all(|r| r.eose && r.received.len() < r.page_limit)
    }
    /// A completed full page is evidence of a lower bound, unlike an unanswered request.
    pub fn count_limited(&self, filter: &lava89_protocol::NostrFilter) -> bool {
        // Check cheap page evidence before comparing batched filters for every row. A shown
        // row asks this for its counts each time its view is drawn, so the filter is put in
        // canonical form once, not once for every open request.
        let requested = crate::engine::filter_identity::canonical(filter.clone());
        self.requests.values().any(|r| {
            (r.page_eose || r.eose)
                && r.received.len() >= r.page_limit
                && canonical_count_matches(&requested, &r.filter)
        })
    }
}
pub(in crate::engine) fn count_filter_matches(
    filter: &lava89_protocol::NostrFilter,
    actual: &lava89_protocol::NostrFilter,
) -> bool {
    canonical_count_matches(
        &crate::engine::filter_identity::canonical(filter.clone()),
        actual,
    )
}
/// `count_filter_matches` for a filter already in canonical form.
fn canonical_count_matches(
    requested: &lava89_protocol::NostrFilter,
    actual: &lava89_protocol::NostrFilter,
) -> bool {
    // Only the values of "e" and the kinds may be widened below, so filters with other tag
    // names can never be the same; most open requests (authors' notes) end here.
    if !requested.tags.keys().eq(actual.tags.keys()) {
        return false;
    }
    let mut requested = std::borrow::Cow::Borrowed(requested);
    if matches!(
        requested.kinds.as_deref(),
        Some(crate::kinds::NOTE_COUNTS | crate::kinds::CHANNEL_COUNTS)
    ) && let (Some(ids), Some(batch)) = (requested.tags.get("e"), actual.tags.get("e"))
        && ids.iter().all(|id| batch.contains(id))
    {
        let requested = requested.to_mut();
        requested.tags.insert("e".into(), batch.clone());
        if actual.kinds.as_ref().is_some_and(|ks| {
            requested
                .kinds
                .as_ref()
                .is_some_and(|want| want.iter().all(|k| ks.contains(k)))
        }) {
            requested.kinds = actual.kinds.clone();
        }
    }
    want_key::same(actual, &requested)
}
