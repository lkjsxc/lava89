//! Bounded account-scoped grace for signed mutations, independent of any browser clock.
use std::collections::BTreeMap;

pub mod edit;
pub mod projection;
mod retry;
pub mod wire;
use edit::Edit;

pub const WINDOW_MS: u64 = 12_000;
const LIMIT: usize = 64;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Request {
    pub client: u64,
    pub req: String,
}

#[derive(Clone)]
pub struct Ticket {
    pub request: Request,
    pub edit: Edit,
    pub deadline: u64,
}

#[derive(Default)]
pub struct Queue {
    // At most LIMIT live actions across all accounts and attached clients.
    waiting: BTreeMap<Request, Ticket>,
    sending: BTreeMap<Request, Ticket>,
}

impl Queue {
    pub fn stage(
        &mut self,
        request: Request,
        edit: Edit,
        now: u64,
    ) -> Result<(u64, Option<Request>), &'static str> {
        if request.req.len() > 128
            || self.waiting.contains_key(&request)
            || self.sending.contains_key(&request)
        {
            return Err("action-limit-or-duplicate");
        }
        let replaced = self.supersede(&edit, now);
        if replaced.is_none() && self.waiting.len() + self.sending.len() >= LIMIT {
            return Err("action-limit-or-duplicate");
        }
        let deadline = now.saturating_add(WINDOW_MS);
        self.waiting.insert(
            request.clone(),
            Ticket {
                request,
                edit,
                deadline,
            },
        );
        Ok((deadline, replaced))
    }

    pub fn supersede(&mut self, edit: &Edit, now: u64) -> Option<Request> {
        let old = self
            .waiting
            .values()
            .find(|item| now < item.deadline && item.edit.same_target(edit))?;
        let old = old.request.clone();
        self.waiting.remove(&old);
        Some(old)
    }

    pub fn cancel(&mut self, request: &Request, now: u64) -> bool {
        if self
            .waiting
            .get(request)
            .is_some_and(|ticket| now < ticket.deadline)
        {
            self.waiting.remove(request);
            return true;
        }
        false
    }

    pub fn hurry(&mut self, client: u64, now: u64) {
        for ticket in self.waiting.values_mut() {
            if ticket.request.client == client {
                ticket.deadline = ticket.deadline.min(now);
            }
        }
    }

    /// Keep one signer/publisher in flight per replaceable list across all clients.
    pub fn due(&mut self, now: u64) -> Vec<Ticket> {
        let mut due: Vec<_> = self
            .waiting
            .values()
            .filter(|ticket| ticket.deadline <= now)
            .map(|ticket| (ticket.deadline, ticket.request.clone()))
            .collect();
        due.sort_unstable();
        let mut ready = Vec::new();
        for (_, request) in due {
            let edit = &self.waiting[&request].edit;
            if self.sending.values().any(|item| item.edit.same_lane(edit)) {
                continue;
            }
            if let Some(ticket) = self.waiting.remove(&request) {
                self.sending.insert(request, ticket.clone());
                ready.push(ticket);
            }
        }
        ready
    }

    pub fn deadline(&self) -> Option<u64> {
        self.waiting
            .values()
            .filter(|ticket| {
                !self
                    .sending
                    .values()
                    .any(|item| item.edit.same_lane(&ticket.edit))
            })
            .map(|ticket| ticket.deadline)
            .min()
    }

    pub fn is_empty(&self) -> bool {
        self.waiting.is_empty() && self.sending.is_empty()
    }

    pub fn has_client(&self, client: u64) -> bool {
        self.waiting
            .keys()
            .chain(self.sending.keys())
            .any(|key| key.client == client)
    }

    pub fn finish(&mut self, request: &Request) -> Option<Ticket> {
        self.sending.remove(request)
    }
}

impl super::Engine {
    /// Called on each committed account change. A later re-add must never
    /// revive a grace ticket, a relay lookup or a pending signature.
    pub fn reconcile_follow_accounts(
        &mut self,
        before: &super::accounts::Accounts,
        after: &super::accounts::Accounts,
        queue: &mut Queue,
        now: u64,
    ) -> Vec<Request> {
        use super::protocol::Output;
        let revoked = before.revoked_signers(after);
        let mut cancelled = vec![];
        if revoked.is_empty() {
            return cancelled;
        }
        queue.waiting.retain(|req, ticket| {
            if ticket.edit.kind() == 3 && revoked.contains(&ticket.edit.account) {
                cancelled.push(req.clone());
                return false;
            }
            true
        });
        for req in &cancelled {
            self.preview_action_window(req.clone(), None);
        }
        // Already dispatched tickets settle through the normal Worker error path.
        let reads: Vec<_> = self
            .channel_pending
            .iter()
            .filter(|(_, p)| p.kind() == 3 && revoked.contains(&p.account))
            .map(|(req, _)| req.clone())
            .collect();
        for req in reads {
            self.channel_pending.remove(&req);
            self.error(Some(req), "cancelled");
        }
        let signing: Vec<_> = self
            .signing
            .iter()
            .filter(|(_, p)| p.event.kind == 3 && revoked.contains(&p.event.pubkey))
            .map(|(req, _)| req.clone())
            .collect();
        self.outgoing.retain(|out| !matches!(out, Output::Sign{event,..} if event.kind == 3 && revoked.contains(&event.pubkey)));
        for req in signing {
            self.refuse_sign(req, "cancelled");
        }
        self.replan(now);
        cancelled
    }
}

#[cfg(test)]
mod tests;
