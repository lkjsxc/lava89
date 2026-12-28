//! A sent reaction, repost or poll vote has one bounded readback phase after its send deadline.
use super::{delivery::Receipt, *};
use crate::engine::protocol::Delivery;
use crate::engine::publication_plan::Destination;

const ACT_RECEIPT_WAIT_MS: u64 = 30_000;

impl Publication {
    pub(super) fn counted_act_deadline(&self, deliveries: &[Delivery], now: u64) -> Option<u64> {
        (self.counted_act
            && !self.reported_success
            && !deliveries.iter().any(|d| d.state == "accepted")
            && deliveries
                .iter()
                .any(|d| d.state == "timeout" && self.transport_confirmed.contains(&d.relay)))
        .then(|| now.saturating_add(ACT_RECEIPT_WAIT_MS))
    }
}

impl Receipt {
    pub(super) fn resolving_act(&self) -> bool {
        self.act_deadline.is_some()
    }
}

impl Network {
    pub(in crate::engine) fn can_stage_publication(&self, id: &str) -> bool {
        self.publications.len() + self.receipts.values().filter(|r| r.resolving_act()).count() < 64
            && !self.publications.contains_key(id)
            && !self.receipts.get(id).is_some_and(|r| r.resolving_act())
    }

    pub(in crate::engine) fn stage_counted_act(
        &mut self,
        req: String,
        event: NostrEvent,
        routes: Vec<Destination>,
        now: u64,
    ) -> bool {
        let id = event.id.clone();
        let author = event.pubkey.clone();
        if self.stage_publication(req, event, routes, now, author)
            && let Some(publication) = self.publications.get_mut(&id)
        {
            publication.counted_act = true;
            return true;
        }
        false
    }

    pub(super) fn confirm_delivery(&mut self, relay: &str, id: &str, now: u64) {
        if let Some(p) = self.publications.get_mut(id)
            && !p.counted_act
        {
            if p.event.kind != 1 && p.attempted.contains(relay) {
                p.observed.insert(relay.into());
            }
            return;
        }
        if self.publications.contains_key(id)
            || self.receipts.get(id).is_some_and(|r| r.echo_confirmation)
        {
            self.answer_delivery(id, relay, true, "", now);
        }
    }

    pub(super) fn resolve_counted_act_receipt(&mut self, id: &str, now: u64) {
        let Some(receipt) = self.receipts.get_mut(id) else {
            return;
        };
        let Some(deadline) = receipt.act_deadline else {
            return;
        };
        if now < deadline
            && !receipt.deliveries.iter().any(|d| d.state == "accepted")
            && receipt.deliveries.iter().any(|d| d.state == "timeout")
        {
            return;
        }
        receipt.act_deadline = None;
        self.output.push(Output::Result {
            req: receipt.req.clone(),
            id: Some(id.into()),
            error: None,
            deliveries: receipt.deliveries.clone(),
        });
        self.prune_receipts();
    }

    pub(super) fn expire_counted_act_receipts(&mut self, now: u64) {
        let expired = self
            .receipts
            .iter()
            .filter(|(_, r)| r.act_deadline.is_some_and(|at| now >= at))
            .map(|(id, _)| id.clone())
            .collect::<Vec<_>>();
        for id in expired {
            self.resolve_counted_act_receipt(&id, now);
        }
    }
}

#[cfg(test)]
#[path = "network_counted_act_receipt_test.rs"]
mod tests;
