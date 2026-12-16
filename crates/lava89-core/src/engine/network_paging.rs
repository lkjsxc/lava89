//! Each route advances its own historical tail; completion is the route union.
//! Evidence lives in requests and is released with the last owning view.
use super::*;
impl Network {
    pub(in crate::engine) fn history_page_stalled(&self, sub: &str, filter: &NostrFilter) -> bool {
        let filter = crate::engine::filter_identity::canonical(filter.clone());
        let mut requests = self
            .requests
            .values()
            .filter(|r| r.owns_time(None) && r.members.contains(sub) && r.page_filter == filter)
            .peekable();
        requests.peek().is_some()
            && self
                .page_cursor(&filter)
                .is_none_or(|cursor| filter.until == Some(cursor))
            && requests.all(|r| {
                r.answered_page()
                    || r.complete
                    || r.retryable_page_timeout()
                    || (r.shard.is_some() && self.shard_stalled(r, self.now))
            })
    }

    pub(in crate::engine) fn retry_history_page(
        &mut self,
        sub: &str,
        filter: &NostrFilter,
        now: u64,
    ) {
        let filter = crate::engine::filter_identity::canonical(filter.clone());
        for r in self.requests.values_mut().filter(|r| {
            r.owns_time(None)
                && r.members.contains(sub)
                && r.page_filter == filter
                && r.retryable_page_timeout()
                && self.relays.get(&r.relay).is_some_and(|peer| peer.online)
        }) {
            r.complete = false;
            r.ready_at = now;
        }
    }

    pub fn page_finished(&self, filter: &lava89_protocol::NostrFilter) -> bool {
        let filter = crate::engine::filter_identity::canonical(filter.clone());
        let requests: Vec<_> = self
            .requests
            .values()
            .filter(|r| r.owns_time(None) && r.page_filter == filter)
            .collect();
        // An unfinished route remains unknown, but must not veto successful
        // history forever after a refusal or its original page deadline.
        requests.iter().any(|r| r.answered_page())
            && requests.iter().all(|r| {
                r.answered_page()
                    || r.complete
                    || (r.shard.is_some() && self.shard_stalled(r, self.now))
                    || (r.asked && self.now >= r.initial_deadline)
                    || self
                        .relays
                        .get(&r.relay)
                        .is_some_and(|relay| !relay.online && relay.failures > 0)
            })
    }

    pub(super) fn preceding_page(&self, request: &Request, logical: &NostrFilter) -> bool {
        if !request.owns_time(None)
            || logical.until.is_none()
            || want_key::same(&request.page_filter, logical)
        {
            return false;
        }
        let mut family = request.page_filter.clone();
        family.until = logical.until;
        want_key::same(&family, logical) && self.page_cursor(&request.page_filter) == logical.until
    }
    pub(super) fn pending_page_routes(
        &self,
        sub: &str,
        logical: &NostrFilter,
        query: &Query,
    ) -> Vec<String> {
        self.requests
            .values()
            // A full completed page also owes its remaining tail. Another view
            // may already occupy both ordinary slots at the next cursor.
            .filter(|r| {
                (!r.page_eose || r.received.len() >= r.page_limit)
                    && r.shard.is_none()
                    && r.members.contains(sub)
                    && self.preceding_page(r, logical)
            })
            .map(|r| &r.relay)
            // A healthy route can advance while a still-permitted route owes its tail.
            .filter(|&url| {
                self.has_reader(url)
                    && (query.filters.relay_hints.contains(url)
                        || (query.source == Source::Relay && query.target.as_ref() == Some(url))
                        || self.known.get(url).is_some_and(|usage| match query.source {
                            Source::Search => usage.search,
                            Source::Channels => usage.read || usage.search,
                            Source::Relay => false,
                            _ => usage.read,
                        }))
            })
            .cloned()
            .collect()
    }
    pub(super) fn page_request(
        &self,
        relay: &str,
        logical: &NostrFilter,
        members: &BTreeSet<String>,
        shard: Option<&author_shards::Shard>,
    ) -> (NostrFilter, bool, Option<String>) {
        let mut filter = shard.map_or_else(|| logical.clone(), |shard| shard.apply(logical));
        if logical.until.is_none() {
            return (filter, false, None);
        }
        let previous = self
            .requests
            .iter()
            .filter(|(_, r)| {
                r.relay == relay
                    && r.shard.as_ref() == shard
                    && !r.members.is_disjoint(members)
                    && self.preceding_page(r, logical)
            })
            .min_by_key(|(_, r)| r.page_filter.until.unwrap_or(u64::MAX));
        let Some((id, previous)) = previous else {
            return (filter, false, None);
        };
        // A failed or interrupted route still owes the whole original span.
        // Borrowing another route's cursor would silently lose that route's gap.
        if !previous.answered_page() || previous.shard_frontier_stalled() {
            return (previous.filter.clone(), false, Some(id.clone()));
        }
        // A recovered route can make the union cursor newer while it catches up.
        // Already successful routes keep their own tail; they never rewind.
        let full = previous.received.len() >= previous.page_limit;
        let exhausted = previous.cached_until.is_none() && !full;
        // A cache-resumed head read only from `since`; its oldest arrival is not where it ends.
        // Continue from what it still owes below, as `page_cursor` does (Post 159824).
        let owed = (!full).then(|| self.owed_below(previous)).flatten();
        filter.until = owed
            .or(previous.oldest)
            .or(previous.filter.until)
            .or(logical.until);
        (filter, exhausted, None)
    }
}
impl Request {
    pub(in crate::engine) fn answered_page(&self) -> bool {
        self.page_eose
            && (self.shard.is_none() || (!self.verification_retry && self.received.verified()))
    }
    pub(in crate::engine) fn shard_frontier_stalled(&self) -> bool {
        self.shard.is_some()
            && self.answered_page()
            && self.received.len() >= self.page_limit
            && self
                .oldest
                .zip(self.filter.until)
                .is_some_and(|(oldest, until)| oldest >= until)
    }

    pub(super) fn retryable_page_timeout(&self) -> bool {
        !self.page_eose && self.ready_at > self.deadline && self.ready_at != u64::MAX
    }
}
