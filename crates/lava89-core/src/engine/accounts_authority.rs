//! Nonsecret Worker-lifetime authority changes only for successful signer replacement.
use super::Account;
impl Account {
    pub fn authority(&self) -> u64 {
        self.authority
    }
    pub(super) fn renew_authority(&mut self) -> Result<(), &'static str> {
        self.authority = self.authority.checked_add(1).ok_or("internal")?;
        Ok(())
    }
}

impl super::Accounts {
    pub(crate) fn revoked_signers(&self, after: &Self) -> Vec<String> {
        self.entries
            .iter()
            .filter(|old| {
                after.require_signer(&old.pubkey).is_err()
                    || after
                        .entries
                        .iter()
                        .find(|new| new.pubkey == old.pubkey)
                        .is_none_or(|new| new.authority() != old.authority())
            })
            .map(|account| account.pubkey.clone())
            .collect()
    }
}
