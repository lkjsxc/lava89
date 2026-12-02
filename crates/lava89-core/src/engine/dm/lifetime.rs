//! Decrypted normal and archive messages share account revocation.
use super::*;
impl Inbox {
    pub fn is_archive_message(&self, account: &str, id: &str) -> bool {
        self.archive.contains_key(&(account.into(), id.into()))
    }
    pub fn retain_archive(&mut self, accounts: &BTreeSet<String>) {
        let old = self.archive.len();
        self.archive
            .retain(|(account, _), _| accounts.contains(account));
        if self.archive.len() != old {
            self.archive_revision = self.archive_revision.wrapping_add(1);
        }
    }
    pub fn retain_messages(&mut self, accounts: &BTreeSet<String>) {
        self.retain_archive(accounts);
        let old = self.messages.len();
        self.messages.retain(|(a, _), _| accounts.contains(a));
        if self.messages.len() != old {
            self.revision = self.revision.wrapping_add(1);
        }
    }
    pub fn retain_accounts(&mut self, accounts: &BTreeSet<String>) {
        self.retain_archive(accounts);
        let before = (self.messages.len(), self.marks.len());
        self.messages.retain(|(a, _), _| accounts.contains(a));
        self.marks.retain(|key, _| {
            key.split_once(':')
                .is_some_and(|(a, _)| accounts.contains(a))
        });
        if before != (self.messages.len(), self.marks.len()) {
            self.revision = self.revision.wrapping_add(1);
        }
    }
}
