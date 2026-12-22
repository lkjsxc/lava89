use super::*;

/// Relays asked in one probe. A lost list often survives only on a relay the
/// reader does not use, so relays already open for other people are asked too,
/// then a few that are not open: leaving Home closes most of the others.
const RELAYS: usize = 20;
const WIRES: usize = 6;

impl Engine {
    pub(super) fn begin_recovery(&mut self, mut owner: Owner, probe: bool, out: &mut Vec<Output>) {
        let Some((account, _)) = self.care.account.clone() else {
            return;
        };
        let now = owner.as_of;
        let policy = self.care_policy(&account);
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
        let (mut routes, skipped) = if probe {
            self.network.care_routes(now)
        } else {
            Default::default()
        };
        let open = routes.len();
        if probe {
            let lists = cache.iter().flatten();
            let people = lists.flat_map(|list| list.members.iter().map(encode_id));
            let room = RELAYS.saturating_sub(open);
            let usual = &self.note_routes.defaults;
            let dialed = self
                .network
                .care_dial(usual, people, &self.store, room, now);
            routes.extend(dialed);
        }
        let selected = routes.len().min(RELAYS);
        let outside: Vec<_> = routes
            .iter()
            .filter(|url| self.network.care_outside(url))
            .cloned()
            .collect();
        owner.progress = Progress {
            eligible_relays: routes.len() as u16,
            skipped,
            selected_relays: selected as u16,
            outside_relays: outside.len() as u16,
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
            && !owner.chunks(out, list, None, &self.care_muted(&account))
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
        }
        let base = cache
            .as_ref()
            .ok()
            .and_then(|c| c.as_ref())
            .map(Candidate::stamp);
        self.retain_scope(&owner, policy, base, outside.clone());
        if selected == 0 {
            return;
        }
        let attempts = routes
            .into_iter()
            .take(selected)
            .enumerate()
            .map(|(index, relay)| Attempt {
                outside: outside.contains(&relay),
                dialing: index >= open,
                relay,
                wire: format!("fc-{}-{index}", owner.generation),
                dispatch: Dispatch::Waiting,
                ended: false,
                reported: None,
                issue: None,
                rows: 0,
                pending: vec![],
                verified: 0,
                best: None,
                seen: vec![],
            })
            .collect();
        self.network.care = Some(Probe {
            owner,
            account,
            cache_rejected: cache.is_err(),
            attempts,
        });
    }

    pub(super) fn poll_probe(&mut self, now: u64) -> Option<(u64, Vec<Output>)> {
        let p = self.network.care.as_ref()?;
        let client = p.owner.client;
        let expired = now >= p.deadline();
        let dial_over = now >= p.dial_deadline();
        let mut out = vec![];
        let mut close = vec![];
        let mut p = self.network.care.take()?;
        for a in &mut p.attempts {
            let revoked = !self.network.care_permitted(&a.relay);
            let online = self.network.relays.get(&a.relay).is_some_and(|r| r.online);
            a.dialing &= !online && !dial_over && self.network.care_dialing(&a.relay, now);
            let lost = !online && !a.dialing;
            if revoked || (expired && !a.settled()) || (lost && !a.ended) {
                if a.open() {
                    close.push((&a.relay, &a.wire));
                }
                let reason = if revoked {
                    a.best = None;
                    Reason::PolicyChanged
                } else if lost {
                    Reason::Closed
                } else if a.dispatch == Dispatch::Sent {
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
        let muted = if p.attempts.iter().all(Attempt::settled) {
            self.care_muted(&p.account)
        } else {
            HashSet::new()
        };
        // Before the final pass may drop a copy it could not send: an unsent
        // newer list still exists and must still fence kind-3 edits.
        let fences = p.fences(&self.store, now / 1000);
        let finished = p.report(&mut out, &self.store, &muted, now);
        if let Some(scope) = self
            .care
            .ports
            .get_mut(&client)
            .and_then(|port| port.scope.as_mut())
        {
            scope.control.sequence = p.owner.sequence;
            if finished {
                scope.fences = fences;
            }
        }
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
        let free = WIRES.saturating_sub(p.wires().count());
        let next: Vec<_> = p
            .attempts
            .iter()
            .enumerate()
            .filter(|(_, a)| {
                a.dispatch == Dispatch::Waiting && !a.ended && self.care_spare(&a.relay, now)
            })
            .take(free)
            .map(|(index, _)| index)
            .collect();
        for index in next {
            let Some(p) = self.care.as_mut() else { return };
            let a = &mut p.attempts[index];
            a.dispatch = Dispatch::Reserved;
            let (relay, wire, account) = (a.relay.clone(), a.wire.clone(), p.account.clone());
            self.send_care(&relay, &wire, &account);
        }
    }

    /// The Worker reports the immediate result of WebSocket.send. Only the
    /// exact reserved REQ can advance coverage, and only once.
    pub fn care_send_result(&mut self, relay: &str, text: &str, sent: bool) {
        let Some(p) = self.care.as_mut() else { return };
        let Some((wire, _)) = text
            .strip_prefix(r#"["REQ",""#)
            .and_then(|s| s.split_once(r#"","#))
        else {
            return;
        };
        let Some(a) = p.attempts.iter_mut().find(|a| {
            a.dispatch == Dispatch::Reserved && !a.ended && a.relay == relay && a.wire == wire
        }) else {
            return;
        };
        if sent {
            a.dispatch = Dispatch::Sent;
            p.owner.progress.sent_filters += 1;
        } else {
            a.ended = true;
            a.issue = Some(Reason::Closed);
        }
    }
}
