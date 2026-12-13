use super::super::{Phase, Providers, Target, TrustedReceipt};
use super::{Receipts, Total};
use crate::store::Store;

impl Receipts {
    /// The canonical oldest receipt wins independently of arrival order, including
    /// duplicate invoices that point at different targets.
    pub fn get<'a>(&'a self, store: &Store, id: &str) -> Option<&'a TrustedReceipt> {
        let checked = self.entries.get(id)?.checked.as_ref()?;
        let value = checked.result.as_ref().ok()?;
        if !value.retained(store) {
            return None;
        }
        let first = self.groups.get(&value.payment_key())?.first()?;
        (first.1 == value.id).then_some(value)
    }
    /// The one accounting entry for the payment `id` authorizes: its canonical
    /// retained receipt, even when `id` is a later republish of it.
    pub fn canonical<'a>(&'a self, store: &Store, id: &str) -> Option<&'a TrustedReceipt> {
        let checked = self.entries.get(id)?.checked.as_ref()?;
        let value = checked.result.as_ref().ok()?;
        let first = self.groups.get(&value.payment_key())?.first()?;
        self.get(store, &first.1)
    }
    /// Every payment's canonical retained authorized receipt, once each, in no
    /// particular order: the accounting set, bounded by MAX_RECEIPTS. It does not
    /// depend on which raw receipts a query window happens to hold.
    pub fn canonical_all<'a>(
        &'a self,
        store: &'a Store,
    ) -> impl Iterator<Item = &'a TrustedReceipt> + 'a {
        // Same answer as `get` on each group's first member, without rebuilding
        // the payment key: the group is that key, and its first member is canonical.
        self.groups.values().filter_map(move |group| {
            let (_, id) = group.first()?;
            let checked = self.entries.get(id)?.checked.as_ref()?;
            let value = checked.result.as_ref().ok()?;
            value.retained(store).then_some(value)
        })
    }
    /// Includes noncanonical duplicate verdicts so Seen can acknowledge a logical
    /// payment even when the retained canonical raw id changes later.
    pub fn logical_id(&self, store: &Store, id: &str) -> Option<String> {
        let value = self
            .entries
            .get(id)?
            .checked
            .as_ref()?
            .result
            .as_ref()
            .ok()?;
        value.retained(store).then(|| {
            format!(
                "{}:{}:{}",
                value.provider, value.recipient, value.payment_hash
            )
        })
    }
    pub fn rejected(&self, id: &str) -> bool {
        self.entries
            .get(id)
            .and_then(|entry| entry.checked.as_ref())
            .is_some_and(|checked| matches!(checked.result, Err(super::super::Failure::Rejected)))
    }
    pub fn total(&self, store: &Store, providers: &Providers, target: &Target, now: u64) -> Total {
        self.total_for(store, providers, target, now, None).0
    }
    pub(crate) fn total_for(
        &self,
        store: &Store,
        providers: &Providers,
        target: &Target,
        now: u64,
        payer: Option<&str>,
    ) -> (Total, bool) {
        let mut amount = 0_u128;
        let mut mine = false;
        let mut receipts = 0;
        let mut unverified = 0;
        let mut phase = Phase::Ready;
        for id in self.index.get(target).into_iter().flat_map(|i| &i.ids) {
            if let Some(value) = self.get(store, id) {
                amount += u128::from(value.amount_msat);
                receipts += 1;
                mine |= matches!(&value.payer, super::super::Sender::Public { pubkey }
                    if Some(pubkey.as_str()) == payer);
                continue;
            }
            if let Some(status) = self.pending_phase(store, providers, id, now) {
                unverified += 1;
                phase = combine(phase, status);
            }
        }
        for row in self.nutzaps.valid_rows(store, target) {
            amount += row.amount_msat.parse::<u128>().unwrap_or(0);
            receipts += 1;
            mine |= matches!(&row.sender, super::super::Sender::Public { pubkey }
                if Some(pubkey.as_str()) == payer);
        }
        (Total::from_sum(amount, receipts, unverified, phase), mine)
    }
}
pub(super) fn combine(left: Phase, right: Phase) -> Phase {
    for phase in [Phase::Loading, Phase::Failed, Phase::Unsupported] {
        if left == phase || right == phase {
            return phase;
        }
    }
    Phase::Ready
}
