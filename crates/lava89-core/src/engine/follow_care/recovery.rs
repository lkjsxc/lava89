use super::*;
use crate::store::compact::decode_id;
use sha2::{Digest, Sha256};

impl Engine {
    fn care_policy(&self, account: &str) -> ([u8; 32], HashSet<Id>) {
        let (public, hidden) = self.store.reader_mute_tags(account, &self.private_lists);
        let muted = public
            .iter()
            .chain(&hidden)
            .filter(|t| t.first().is_some_and(|k| k == "p"))
            .filter_map(|t| decode_id(t.get(1)?))
            .collect();
        let mut hash = Sha256::new();
        // Never export the private policy or its digest. Changes revoke this scope.
        let _ = serde_json::to_writer(&mut hash, &(public, hidden, &self.network.configured_reads));
        (hash.finalize().into(), muted)
    }

    pub(super) fn begin_recovery(&mut self, mut owner: Owner, probe: bool, out: &mut Vec<Output>) {
        let Some((account, authority)) = self.care.account.clone() else {
            return;
        };
        let now = owner.as_of;
        let (policy, muted) = self.care_policy(&account);
        let cache = self.store.recovery_base(&account, now / 1000);
        let cohort_base = match &cache {
            Ok(Some(c)) => Base::Held {
                id: c.id.clone(),
                created_at_s: c.created_at,
            },
            Ok(None) => Base::NotRetained,
            Err(reason) => Base::Rejected {
                reason: (*reason).into(),
            },
        };
        let routes = if probe {
            self.network.care_routes(now)
        } else {
            vec![]
        };
        let selected = routes.len().min(6);
        owner.progress = Progress {
            eligible_relays: routes.len() as u16,
            selected_relays: selected as u16,
            scheduled_filters: selected as u32,
            omitted: (routes.len() - selected) as u32,
            ..Default::default()
        };
        owner.emit(
            out,
            Update::Started {
                account: account.clone(),
                cohort_base,
                planned: owner.progress,
            },
        );
        if let Ok(Some(list)) = &cache
            && !owner.chunks(out, list, None, &muted)
        {
            owner.finish(
                out,
                Outcome::Failed {
                    error: Error::TooLarge,
                },
            );
            return;
        }
        if !probe || selected == 0 {
            owner.finish(
                out,
                if probe || cache.is_err() {
                    Outcome::Partial
                } else {
                    Outcome::CompleteBounded
                },
            );
            return;
        }
        let attempts = routes
            .into_iter()
            .take(selected)
            .enumerate()
            .map(|(index, relay)| Attempt {
                relay,
                wire: format!("fc-{}-{index}", owner.generation),
                sent: false,
                ended: false,
                reported: None,
                issue: None,
                rows: 0,
                pending: vec![],
                verified: 0,
                best: None,
            })
            .collect();
        self.network.care = Some(Probe {
            owner,
            account,
            authority,
            policy,
            cache_rejected: cache.is_err(),
            attempts,
        });
    }

    /// Called before draining Worker effects. A job never crosses a port or an
    /// account lifetime, even if account A is active again at the next pump.
    pub fn poll_follow_care(&mut self, now: u64) -> Option<(u64, Vec<Output>)> {
        let p = self.network.care.as_ref()?;
        let client = p.owner.client;
        let (policy, muted) = self.care_policy(&p.account);
        if p.owner.epoch != self.care.epoch
            || self
                .care
                .account
                .as_ref()
                .is_none_or(|(key, a)| key != &p.account || *a != p.authority)
            || self.care.ports.get(&client).is_none_or(|port| {
                port.hidden
                    || port.save_data
                    || port
                        .last
                        .as_ref()
                        .is_none_or(|(req, _)| req != &p.owner.req)
            })
            || policy != p.policy
            || self.network.optimizer.hidden
            || self.network.optimizer.save_data
        {
            self.release_care();
            return None;
        }
        let expired = now >= p.deadline();
        let mut out = vec![];
        let mut close = vec![];
        let mut p = self.network.care.take()?;
        for a in &mut p.attempts {
            let revoked = !self.network.care_permitted(&a.relay);
            let lost = !self.network.relays.get(&a.relay).is_some_and(|r| r.online);
            if revoked || (expired && !a.settled()) || (lost && !a.ended) {
                if a.open() {
                    close.push((&a.relay, &a.wire));
                }
                let reason = if revoked {
                    a.best = None;
                    Reason::PolicyChanged
                } else if lost {
                    Reason::Closed
                } else if a.sent {
                    Reason::Timeout
                } else {
                    Reason::Capacity
                };
                a.ended = true;
                a.pending.clear();
                a.issue.get_or_insert(reason);
            }
        }
        for (relay, wire) in close {
            self.network.close_care(relay, wire);
        }
        let finished = p.report(&mut out, &self.store, &muted, now);
        self.network.care = Some(p);
        if finished {
            self.release_care();
        }
        Some((client, out))
    }
}

impl Network {
    /// Only the ordinary scheduler may grant a spare slot, after all regular
    /// wants and delivery checks have had their turn.
    pub(in crate::engine) fn schedule_care(&mut self, now: u64) {
        let Some(p) = &self.care else { return };
        if now >= p.deadline()
            || self.verifying
            || self.optimizer.save_data
            || self.optimizer.hidden
        {
            return;
        }
        let free = 2usize.saturating_sub(p.wires().count());
        let next: Vec<_> = p
            .attempts
            .iter()
            .enumerate()
            .filter(|(_, a)| !a.sent && !a.ended && self.care_spare(&a.relay, now))
            .take(free)
            .map(|(index, _)| index)
            .collect();
        for index in next {
            let Some(p) = self.care.as_mut() else { return };
            let a = &mut p.attempts[index];
            a.sent = true;
            p.owner.progress.sent_filters += 1;
            let (relay, wire, account) = (a.relay.clone(), a.wire.clone(), p.account.clone());
            self.send_care(&relay, &wire, &account);
        }
    }

    pub(in crate::engine) fn interrupt_care(&mut self, relay: &str, reason: Reason) {
        if let Some(p) = self.care.as_mut()
            && let Some(a) = p.attempts.iter_mut().find(|a| a.relay == relay && a.open())
        {
            a.ended = true;
            a.issue.get_or_insert(reason);
            let wire = a.wire.clone();
            self.close_care(relay, &wire);
        }
    }
}
