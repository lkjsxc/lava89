use super::*;

impl Engine {
    /// Called on boot and inside the successful account commit, before routing
    /// changes. Signer authority alone cannot distinguish A -> B -> A.
    pub fn follow_care_accounts(&mut self, accounts: &Accounts, removed: bool) {
        let account = accounts.active.as_ref().and_then(|key| {
            let entry = accounts.entries.iter().find(|a| &a.pubkey == key)?;
            Some((key.clone(), entry.authority()))
        });
        if removed || account != self.care.account {
            self.revoke_scopes();
            self.care.account = account;
            if let Some(epoch) = self.care.epoch.checked_add(1) {
                self.care.epoch = epoch;
            } else {
                self.care.stopped = true;
            }
        }
    }

    /// Revoke immediately. A failed transaction neither advances the committed
    /// epoch nor resurrects the old probe.
    pub fn follow_care_transition(&mut self, blocked: bool) {
        self.care.blocked = blocked;
        if blocked {
            self.revoke_scopes();
        }
    }

    fn revoke_scopes(&mut self) {
        self.care.ports.values_mut().for_each(Port::revoke);
        self.release_care();
    }

    pub fn stop_follow_care(&mut self) {
        self.release_care();
        self.care.stopped = true;
        self.care.ports.clear();
        self.care.epoch = self.care.epoch.saturating_add(1);
    }

    pub fn detach_follow_care(&mut self, client: u64) {
        self.care.ports.remove(&client);
        if self
            .network
            .care
            .as_ref()
            .is_some_and(|p| p.owner.client == client)
        {
            self.release_care();
        }
    }

    pub fn follow_care_hint(&mut self, client: u64, hidden: bool, save_data: bool) {
        let port = self.care.ports.entry(client).or_default();
        let revoke = hidden || port.save_data != save_data;
        if revoke {
            port.revoke();
        }
        port.hidden = hidden;
        port.save_data = save_data;
        if revoke
            && self
                .network
                .care
                .as_ref()
                .is_some_and(|p| p.owner.client == client)
        {
            self.release_care();
        }
    }

    pub fn cancel_follow_care(&mut self, client: u64, req: &str) -> Vec<Output> {
        let mut out = vec![];
        if let Some(port) = self.care.ports.get_mut(&client)
            && port.scope.as_ref().is_some_and(|s| s.control.req == req)
        {
            port.scope = None;
        }
        if let Some(p) = &mut self.network.care
            && p.owner.client == client
            && p.owner.req == req
        {
            p.owner.finish(&mut out, Outcome::Cancelled);
            self.release_care();
        }
        out
    }

    pub(super) fn release_care(&mut self) {
        if let Some(probe) = self.network.care.take() {
            for attempt in probe.attempts.into_iter().filter(Attempt::open) {
                self.network.close_care(&attempt.relay, &attempt.wire);
            }
            self.yield_care_queue();
        }
    }

    /// Release at most twelve diagnostic candidates, in descending queue
    /// order. A promoted ordinary row keeps its own ID and byte charge.
    pub(in crate::engine) fn yield_care_queue(&mut self) {
        let indices: Vec<_> = self
            .queue
            .iter()
            .enumerate()
            .rev()
            .filter_map(|(i, q)| q.diagnostic().then_some(i))
            .collect();
        for index in indices {
            let Some(q) = self.dequeue(index) else {
                continue;
            };
            let Some(p) = self.network.care.as_mut() else {
                continue;
            };
            for a in &mut p.attempts {
                if let Some(i) = a.pending.iter().position(|(seq, _)| *seq == q.sequence) {
                    a.pending.remove(i);
                    a.issue.get_or_insert(Reason::QueueLoss);
                }
            }
        }
    }

    pub fn follow_care_deadline(&self) -> Option<u64> {
        self.network.care.as_ref().map(Probe::deadline)
    }

    pub fn start_follow_care(&mut self, client: u64, start: Start, now: u64) -> Vec<Output> {
        let Start { mut req, query } = start;
        if req.len() > 64 {
            req.clear();
        }
        let mut out = vec![];
        if self.care.stopped {
            return out;
        }
        let port = self.care.ports.entry(client).or_default();
        if port.last.as_ref().is_some_and(|(id, _)| *id == req)
            || self
                .network
                .care
                .as_ref()
                .is_some_and(|p| p.owner.client == client && p.owner.req == req)
        {
            return out;
        }
        let Some(generation) = self.care.generation.checked_add(1) else {
            return out;
        };
        self.care.generation = generation;
        let mut owner = Owner {
            client,
            req,
            generation,
            epoch: self.care.epoch,
            as_of: now,
            sequence: 0,
            bytes: 0,
            progress: Progress::default(),
        };
        let probe = matches!(
            query,
            Query::Recovery {
                mode: ReadMode::Probe
            }
        );
        let failure = if owner.req.is_empty() {
            Some(Error::Invalid)
        } else if !matches!(
            query,
            Query::Recovery {
                mode: ReadMode::Probe | ReadMode::CacheOnly
            }
        ) {
            Some(Error::Unsupported)
        } else if self.care.account.is_none() {
            Some(Error::AccountUnavailable)
        } else if port.hidden
            || self.network.optimizer.hidden
            || (probe && (port.save_data || self.network.optimizer.save_data))
        {
            Some(Error::Restricted)
        } else if self.care.blocked
            || port
                .last
                .as_ref()
                .is_some_and(|(_, at)| now.saturating_sub(*at) < 1000)
            || (probe
                && (self
                    .network
                    .care
                    .as_ref()
                    .is_some_and(|p| p.owner.client != client)
                    || self
                        .care
                        .last_probe
                        .is_some_and(|at| now.saturating_sub(at) < 5000)))
        {
            Some(Error::Busy)
        } else {
            None
        };
        if let Some(error) = failure {
            owner.finish(&mut out, Outcome::Failed { error });
            return out;
        }
        port.last = Some((owner.req.clone(), now));
        port.scope = None;
        if let Some(p) = &mut self.network.care
            && p.owner.client == client
        {
            p.owner.finish(&mut out, Outcome::Cancelled);
            self.release_care();
        }
        if probe {
            self.care.last_probe = Some(now);
        }
        self.begin_recovery(owner, probe, &mut out);
        out
    }
}
