//! Emoji writes require saved signing authority, including retransmitting a signed list.
use crate::engine::{
    Engine,
    accounts::Accounts,
    protocol::Output,
    wire::{Input, actions::Action},
};

impl Engine {
    /// Used before Worker dispatch; account-bound Undo may retain its original saved signer.
    pub fn authorize_emoji_action(accounts: &Accounts, input: &Input) -> Result<(), &'static str> {
        if let Input::Act {
            action:
                Action::EmojiEdit { account, .. }
                | Action::EmojiRetry { account, .. }
                | Action::EmojiSet(super::super::emoji_home::Request { account, .. }),
            ..
        } = input
        {
            accounts.require_signer(account)?;
        }
        Ok(())
    }
    /// Only a successfully committed account mutation revokes pending effects.
    pub fn reconcile_emoji_accounts(&mut self, before: &Accounts, after: &Accounts, now: u64) {
        let revoked: Vec<_> = before
            .entries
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
            .collect();
        if revoked.is_empty() {
            return;
        }
        let pending: Vec<_> = self
            .emoji_pending
            .iter()
            .filter(|(_, pending)| revoked.contains(&pending.account))
            .map(|(req, _)| req.clone())
            .collect();
        for req in pending {
            self.emoji_pending.remove(&req);
            self.error(Some(req), "cancelled");
        }
        let signing: Vec<_> = self
            .signing
            .iter()
            .filter(|(_, pending)| {
                super::super::emoji_home::is_emoji_write(pending.event.kind, &pending.event.tags)
                    && revoked.contains(&pending.event.pubkey)
            })
            .map(|(req, _)| req.clone())
            .collect();
        self.outgoing
            .retain(|output| !matches!(output, Output::Sign { req, .. } if signing.contains(req)));
        for req in signing {
            self.refuse_sign(req, "cancelled");
        }
        let sends: Vec<_> = self
            .network
            .publications
            .iter()
            .filter(|(_, pending)| {
                super::super::emoji_home::is_emoji_write(pending.event.kind, &pending.event.tags)
                    && revoked.contains(&pending.event.pubkey)
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in sends {
            self.network.cancel_publication(&id);
        }
        self.replan(now);
    }
}
