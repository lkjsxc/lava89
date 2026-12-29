//! Receipts whose recipient's wallet server cannot be asked: shown as unverified, counted nowhere.
use super::super::receipt_fit::settle;
use super::*;

/// A receipt as the reader may see it.
#[derive(Clone, Copy)]
pub struct Shown<'a> {
    pub receipt: &'a TrustedReceipt,
    /// False: its own words only. The recipient's wallet server could not be asked who signs for it.
    pub verified: bool,
}
impl Checked {
    /// Accepted before its event was here.
    pub(super) fn unsettled(&self) -> bool {
        self.provisional && self.result.is_ok()
    }
}
impl Entry {
    pub(super) fn held(&self, store: &Store) -> bool {
        self.target.as_ref().is_some_and(|t| t.held(store))
    }
    /// Only a receipt with no verdict, for a server that could not be asked, and once more when its event, a newer
    /// profile of its recipient or, after a refusal, another revision of its address arrives.
    pub(super) fn claimable(&self, store: &Store, providers: &Providers) -> bool {
        let binding = self
            .recipient
            .as_deref()
            .and_then(|r| providers.unasked(store, r));
        let Some(binding) = binding.filter(|_| self.checked.is_none()) else {
            return false;
        };
        self.claim.as_ref().is_none_or(|c| {
            (c.unsettled() && self.held(store))
                || self.claim_profile.as_ref() != Some(&binding.profile)
                || (c.result.is_err() && c.revision != self.revision(store))
        })
    }
    fn revision(&self, store: &Store) -> Option<String> {
        self.target.as_ref().and_then(|t| t.revision(store))
    }
}
impl Receipts {
    /// Hold what was accepted before its event was here against that event.
    pub(super) fn settle(&mut self, store: &Store, id: &str) {
        let Some(entry) = self.entries.get(id) else {
            return;
        };
        let checked = entry.checked.is_some();
        let kept = if checked {
            &entry.checked
        } else {
            &entry.claim
        };
        let Some(Ok(value)) = kept.as_ref().map(|c| &c.result) else {
            return;
        };
        let refused = match settle(store, value) {
            Ok(false) => return,
            Ok(true) => None,
            Err(error) => Some(error),
        };
        if refused.is_some() && checked {
            self.detach(id);
        }
        if let Some(entry) = self.entries.get_mut(id) {
            let revision = entry.target.as_ref().and_then(|t| t.revision(store));
            let kept = if checked {
                &mut entry.checked
            } else {
                &mut entry.claim
            };
            if let Some(kept) = kept {
                kept.provisional = false;
                kept.revision = revision;
                if let Some(error) = refused {
                    kept.result = Err(error);
                }
            }
        }
        self.revision = self.revision.saturating_add(1);
    }
    pub(super) fn claim(
        &mut self,
        id: &str,
        profile: &str,
        result: Result<TrustedReceipt>,
        store: &Store,
        now: u64,
    ) {
        if let Some(entry) = self.entries.get_mut(id) {
            entry.claim_profile = Some(profile.to_owned());
            entry.claim = Some(Checked {
                attempt: Weak::new(),
                provisional: result.as_ref().is_ok_and(|v| !v.target.held(store)),
                result,
                retry_capacity: false,
                revision: entry.revision(store),
                at: now,
            });
            self.revision = self.revision.saturating_add(1);
        }
    }
    pub(super) fn unclaim(&mut self, id: &str) {
        self.unqueue(id);
        if let Some(entry) = self.entries.get_mut(id) {
            entry.claim = None;
            self.revision = self.revision.saturating_add(1);
        }
    }
    fn unverified(&self, store: &Store, id: &str) -> Option<&TrustedReceipt> {
        let entry = self.entries.get(id).filter(|e| e.checked.is_none())?;
        let value = entry.claim.as_ref()?.result.as_ref().ok()?;
        value.retained(store).then_some(value)
    }
    /// The verified receipt, or what an unverifiable one says. Totals, unread marks and answers use `get` instead.
    pub fn shown<'a>(&'a self, store: &Store, id: &str) -> Option<Shown<'a>> {
        let verified = self.get(store, id);
        let receipt = verified.or_else(|| self.unverified(store, id))?;
        Some(Shown {
            receipt,
            verified: verified.is_some(),
        })
    }
    /// Every unverifiable receipt that can be shown, in no particular order.
    pub fn claims<'a>(&'a self, store: &'a Store) -> impl Iterator<Item = &'a TrustedReceipt> + 'a {
        self.entries
            .iter()
            .filter(|(_, entry)| entry.claim.is_some())
            .filter_map(move |(id, _)| self.unverified(store, id))
    }
}
