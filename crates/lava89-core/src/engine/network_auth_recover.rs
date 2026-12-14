//! A repeated auth-required after success needs a new challenge. Allow a short
//! interval for a rotated challenge before replacing this connection once.
use super::*;

impl Network {
    pub(super) fn refresh_stale_auth(&mut self, now: u64) {
        let mut reconnect = Vec::new();
        let mut refuse = Vec::new();
        for (url, relay) in &mut self.relays {
            let auth = &mut relay.auth;
            auth.refreshed
                .retain(|id| self.requests.contains_key(id) || self.publications.contains_key(id));
            if !relay.online || auth.pending.is_some() || !auth.stale_at.is_some_and(|t| now >= t) {
                continue;
            }
            let stale = |account: &str| {
                self.auth_signers.contains(account)
                    && (auth.challenge.is_none() || auth.tried.contains(account))
            };
            let mut reset = false;
            for id in &auth.writes {
                let Some(p) = self.publications.get(id).filter(|p| p.pending_on(url, now)) else {
                    continue;
                };
                let owner = &p.auth_account;
                if stale(owner) {
                    if (auth.challenge.is_none() || auth.authorized.contains(owner))
                        && auth.refreshed.insert(id.clone())
                    {
                        reset = true;
                    } else {
                        refuse.push((url.clone(), id.clone()));
                    }
                }
            }
            for id in &auth.blocked {
                let Some(q) = self
                    .requests
                    .get_mut(id)
                    .filter(|q| !q.complete && now < q.deadline)
                else {
                    continue;
                };
                let mut accounts = self
                    .auth_signers
                    .iter()
                    .filter(|a| request_needs(&q.filter, a, self.auth_active.as_deref()))
                    .peekable();
                if accounts.peek().is_none() || !accounts.clone().all(|a| stale(a)) {
                    continue;
                }
                if (auth.challenge.is_none() || accounts.any(|a| auth.authorized.contains(a)))
                    && auth.refreshed.insert(id.clone())
                {
                    reset = true;
                } else {
                    q.complete = true;
                    q.ready_at = now;
                }
            }
            if reset {
                reconnect.push(url.clone());
            }
        }
        for (url, id) in refuse {
            self.answer_delivery(
                &id,
                &url,
                false,
                "auth-required: authentication unavailable",
                now,
            );
        }
        for url in reconnect {
            self.disconnected(&url, now);
        }
    }
}
