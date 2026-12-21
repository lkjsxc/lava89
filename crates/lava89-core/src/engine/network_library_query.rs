use super::*;
impl LibraryNetwork {
    pub(super) fn remove_requests(&mut self, sub: &str, relay: Option<&str>) {
        let owned = |r: &Request| r.members.contains(sub) && relay.is_none_or(|url| r.relay == url);
        let wires: BTreeSet<_> = self
            .net
            .requests
            .values()
            .filter(|r| owned(r) && r.sent)
            .map(|r| (r.relay.clone(), r.wire_id.clone()))
            .collect();
        self.net.requests.retain(|_, r| !owned(r));
        self.net.reported.remove(sub);
        for (relay, wire) in wires {
            self.net.close_group(&relay, &wire);
        }
    }
    pub fn relay_urls(&self) -> &[String] {
        &self.net.relay_order
    }

    pub fn query(
        &mut self,
        sub: String,
        filters: Vec<Value>,
        now: u64,
    ) -> Result<(), &'static str> {
        self.subscribe(sub.clone(), filters, now)?;
        if let Some(state) = self.subs.get_mut(&sub) {
            state.detailed = true;
        }
        Ok(())
    }

    // A detailed query owns its original relay set. Never convert an interrupted
    // request into an empty EOSE when setRelays replaces the live subscriptions.
    pub(super) fn end_queries(&mut self) {
        for url in self.net.relay_order.clone() {
            self.query_disconnected(&url);
        }
        self.subs.retain(|_, s| !s.detailed);
    }

    fn owners(&self, relay: &str, wire: Option<&str>) -> BTreeSet<String> {
        self.net
            .requests
            .values()
            .filter(|r| r.relay == relay && wire.is_none_or(|id| r.sent && r.wire_id == id))
            .flat_map(|r| &r.members)
            .filter(|sub| self.subs.get(*sub).is_some_and(|s| s.detailed))
            .cloned()
            .collect()
    }

    fn terminal(&mut self, sub: &str, url: &str, status: &str, reason: Option<&str>) {
        self.remove_requests(sub, Some(url));
        let mut result = json!({"url":url,"status":status});
        if let Some(text) = reason {
            result["reason"] = Value::String(text.chars().take(512).collect());
        }
        self.output
            .push(json!({"t":"relay","sub":sub,"result":result}));
    }

    fn query_disconnected(&mut self, url: &str) {
        for sub in self.owners(url, None) {
            self.terminal(&sub, url, "disconnected", None);
        }
    }

    pub(super) fn query_closed(&mut self, relay: &str, wire: &str, reason: &str) {
        for sub in self.owners(relay, Some(wire)) {
            if reason.starts_with("auth-required:") && self.can_auth_read(relay, wire) {
                continue;
            }
            self.terminal(&sub, relay, "closed", Some(reason));
        }
    }

    pub(super) fn settle_queries(&mut self) {
        if !self.subs.values().any(|s| s.detailed) {
            return;
        }
        // The scheduler also disconnects idle sockets after their last page
        // or failed authentication. Preserve that terminal result first.
        self.settle_pages();
        let lost: Vec<_> = self
            .net
            .effects
            .iter()
            .filter_map(|e| match e {
                Effect::Disconnect(url) => Some(url.clone()),
                _ => None,
            })
            .collect();
        for url in lost {
            self.query_disconnected(&url);
        }
    }

    fn settle_pages(&mut self) {
        if !self
            .net
            .requests
            .values()
            .any(|r| r.page_eose || r.complete)
        {
            return;
        }
        // Aggregate by owner and relay, even when the scheduler split an
        // envelope. A full page cannot prove the absence of another match.
        #[derive(Default)]
        struct Progress {
            pending: bool,
            failed: bool,
            full: bool,
        }
        let mut groups = BTreeMap::new();
        for r in self.net.requests.values() {
            for sub in &r.members {
                if !self.subs.get(sub).is_some_and(|s| s.detailed) {
                    continue;
                }
                let group = groups
                    .entry((sub, &r.relay))
                    .or_insert_with(Progress::default);
                group.pending |= !r.page_eose;
                group.failed |= r.complete && !r.page_eose;
                group.full |= r.received.len() >= r.page_limit;
            }
        }
        let done: Vec<_> = groups
            .into_iter()
            .filter(|(_, g)| g.failed || !g.pending)
            .map(|((s, u), g)| (s.clone(), u.clone(), g))
            .collect();
        for (sub, url, g) in done {
            if g.failed {
                let reason = self.net.relays.get(&url).and_then(|r| r.last_error.clone());
                self.terminal(
                    &sub,
                    &url,
                    "closed",
                    reason.as_deref().or(Some("authentication-failed")),
                );
            } else {
                self.terminal(&sub, &url, if g.full { "truncated" } else { "eose" }, None);
            }
        }
    }
}
