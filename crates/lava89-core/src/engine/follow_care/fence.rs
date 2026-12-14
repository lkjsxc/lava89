//! A recovery read can verify a newer signed contact list than the Store's
//! own, which it deliberately does not install. While an owner still holds
//! that evidence, no kind-3 edit may build on the older Store list: the
//! replacement would drop every follow, hint, petname and tag only the newer
//! list carries. Recovery stays a read; this only refuses the stale write.
use super::*;
use crate::store::Event;

impl Probe {
    /// Every distinct verified relay copy so far, not only each relay's
    /// display winner, that is not since deleted or expired. Each stamp is
    /// checked on its own: losing the winner must not hide a copy beside it.
    pub(super) fn fences(&self, store: &Store, now_s: u64) -> Vec<Stamp> {
        let mut fences: Vec<Stamp> = vec![];
        for stamp in self.attempts.iter().flat_map(|a| &a.seen) {
            if !fences.iter().any(|f| f.id == stamp.id)
                && stamp.allowed(store, &self.account, now_s)
            {
                fences.push(stamp.clone());
            }
        }
        fences
    }
}

/// Whether `copy` outranks `base`, or ties it with different content. A tie
/// is refused either way: relays do not agree on which equal-time list wins.
fn outranks(copy: &Stamp, base: Option<&Event>) -> bool {
    base.is_none_or(|b| {
        copy.created_at > b.created_at || (copy.created_at == b.created_at && copy.id != b.id)
    })
}

impl Engine {
    /// True when Follow care knows a signed contact list of `account` that
    /// would be lost by replacing `base` (the Store's list an edit builds on).
    /// Checked when an edit is built and again when its signature returns.
    pub(in crate::engine) fn care_overtaken(
        &self,
        account: &str,
        base: Option<&Event>,
        now_s: u64,
    ) -> bool {
        let held = self
            .care
            .account
            .as_ref()
            .is_some_and(|(key, _)| key == account);
        let retained = self
            .care
            .ports
            .values()
            .filter(|_| held)
            .filter_map(|port| port.scope.as_ref())
            .flat_map(|scope| &scope.fences)
            .filter(|f| f.allowed(&self.store, account, now_s));
        let live = self
            .network
            .care
            .as_ref()
            .filter(|p| p.account == account)
            .map(|p| p.fences(&self.store, now_s))
            .unwrap_or_default();
        retained.chain(&live).any(|f| outranks(f, base))
    }

    /// `care_overtaken` for a kind-3 edit built on the Store's current list.
    pub(in crate::engine) fn care_stale_list(&self, account: &str, kind: u64, now_s: u64) -> bool {
        let base = || self.store.replaceable(account, 3);
        kind == 3 && self.care_overtaken(account, base().as_ref(), now_s)
    }
}
