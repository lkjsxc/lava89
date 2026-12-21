//! Resume or fail only the authenticated owner's blocked work.
use super::*;

#[derive(Clone)]
pub(in crate::engine::network) enum Failure {
    Failed,
    Declined,
    Unavailable,
    Timeout,
    Rejected(String),
}

impl Network {
    pub(in crate::engine::network) fn auth_finished(
        &mut self,
        relay: &str,
        result: Result<(), Failure>,
        now: u64,
    ) {
        let Some((job, _)) = self
            .relays
            .get_mut(relay)
            .and_then(|r| r.auth.pending.take())
        else {
            return;
        };
        self.settle_auth(relay, &job.event.pubkey, result, now);
    }

    // A library refusal can also settle later work before a new challenge arrives.
    pub(in crate::engine::network) fn settle_auth(
        &mut self,
        relay: &str,
        account: &str,
        result: Result<(), Failure>,
        now: u64,
    ) {
        let accepted = result.is_ok();
        // Keep existing diagnostics and publication messages separate from query causes.
        let message = match &result {
            Ok(()) => "",
            Err(Failure::Failed) => "authentication-failed",
            Err(Failure::Declined) => "authentication-declined",
            Err(Failure::Unavailable) => "authentication-unavailable",
            Err(Failure::Timeout) => "authentication-timeout",
            Err(Failure::Rejected(text)) => text.as_str(),
        };
        let Some(r) = self.relays.get_mut(relay) else {
            return;
        };
        let blocked = r.auth.blocked.clone();
        let writes = r
            .auth
            .writes
            .iter()
            .filter(|id| {
                self.publications
                    .get(*id)
                    .is_some_and(|p| p.auth_account == account && p.pending_on(relay, now))
            })
            .cloned()
            .collect::<Vec<_>>();
        r.last_error = if accepted {
            r.auth.authorized.insert(account.to_owned());
            None
        } else {
            Some(message.chars().take(512).collect())
        };
        for id in blocked {
            let Some(q) = self.requests.get_mut(&id) else {
                continue;
            };
            if q.complete
                || now >= q.deadline
                || !request_needs(&q.filter, account, self.auth_active.as_deref())
            {
                continue;
            }
            q.sent = false;
            q.eose = false;
            q.complete = !accepted;
            if q.purpose == "library" {
                q.auth_failure = result.as_ref().err().cloned().map(Box::new);
            }
            q.ready_at = now;
            if accepted {
                r.auth.blocked.remove(&id);
            }
        }
        for id in &writes {
            r.auth.writes.remove(id);
        }
        if r.auth.writes.is_empty() && r.auth.blocked.is_empty() {
            r.auth.stale_at = None;
        }
        for id in writes {
            if accepted {
                if let Some(p) = self.publications.get_mut(&id) {
                    p.sent.remove(relay);
                }
            } else {
                if let Some(p) = self.publications.get_mut(&id) {
                    p.deliveries.insert(relay.into(), "rejected".into());
                    p.messages
                        .insert(relay.into(), message.chars().take(512).collect());
                    let req = p.req.clone();
                    let deliveries = p.delivery();
                    self.update_publication(&id, &deliveries);
                    self.output.push(Output::Delivery { req, deliveries });
                }
            }
        }
        self.profiles_changed = true;
        self.quality_revision = self.quality_revision.wrapping_add(1);
    }
    pub(in crate::engine::network) fn auth_tick(&mut self, now: u64) {
        self.refresh_stale_auth(now);
        let jobs = self
            .relays
            .values()
            .filter_map(|r| r.auth.pending.as_ref())
            .map(|(job, _)| job.clone())
            .collect::<Vec<_>>();
        for job in jobs {
            if !self.auth_needed(&job.relay, &job.event.pubkey, now) {
                self.auth_cancel(&job);
            } else if now >= job.deadline {
                self.auth_finished(&job.relay, Err(Failure::Timeout), now);
            }
        }
        for r in self.relays.values_mut() {
            r.auth.blocked.retain(|id| self.requests.contains_key(id));
            r.auth
                .writes
                .retain(|id| self.publications.contains_key(id));
            for id in &r.auth.blocked {
                if let Some(q) = self.requests.get_mut(id)
                    && !q.complete
                    && now >= q.deadline
                {
                    q.complete = true;
                    if q.purpose == "library" {
                        q.auth_failure = Some(Box::new(Failure::Timeout));
                    }
                    self.profiles_changed = true;
                }
            }
        }
    }
}
