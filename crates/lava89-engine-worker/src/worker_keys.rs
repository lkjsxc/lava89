//! Explicit key operations. All vault mutations share the account transaction queue.
use super::*;
use lava89_core::engine::wire::{Input as I, Session, actions::Action as A};

pub(super) fn receive(h: &mut Host, id: u64, input: I) -> Option<I> {
    if let Err(code) =
        Engine::authorize_emoji_action(&h.accounts, &input).and_then(|_| match &input {
            I::Act {
                action: A::FollowMany(edit),
                ..
            } => h.accounts.require_signer(&edit.account),
            _ => Ok(()),
        })
    {
        if let I::Act { req, .. } = input {
            h.scope.direct(id, &Session::failure(req, code));
        }
        return None;
    }
    match input {
        I::Act { req, action }
            if is_vault(&action)
                || matches!(action, A::WalletConnect { .. } | A::WalletDisconnect { .. }) =>
        {
            let password = match &action {
                A::AccountImportEncrypted { password, .. }
                | A::AccountUnlock { password, .. }
                | A::AccountExportEncrypted { password, .. } => Some(password),
                A::WalletConnect { uri, .. } if uri.len() > lava89_nips::nwc::MAX_URI => {
                    h.scope.direct(id, &Session::failure(req, "too-large"));
                    return None;
                }
                _ => None,
            };
            if h.account_tasks.len() >= 32
                || password.is_some_and(|p| p.len() > lava89_nips::nip49::MAX_PASSWORD_BYTES)
            {
                h.scope.direct(id, &Session::failure(req, "too-large"));
            } else {
                h.account_tasks.push((id, req, action));
            }
            None
        }
        other => Some(other),
    }
}
pub(super) fn is_vault(action: &A) -> bool {
    matches!(
        action,
        A::AccountKey { .. }
            | A::AccountImportEncrypted { .. }
            | A::AccountUnlock { .. }
            | A::AccountLock { .. }
            | A::AccountExportEncrypted { .. }
    )
}
pub(super) fn apply(
    accounts: &mut lava89_core::engine::accounts::Accounts,
    action: &A,
) -> Result<Option<String>, &'static str> {
    match action {
        A::AccountKey { pubkey } => accounts.backup_key(pubkey).map(Some),
        A::AccountImportEncrypted { key, password } => {
            accounts.import_encrypted(key, password).map(|_| None)
        }
        A::AccountUnlock { pubkey, password } => accounts.unlock(pubkey, password).map(|_| None),
        A::AccountLock { pubkey } => accounts.lock(pubkey).map(|_| None),
        A::AccountExportEncrypted {
            pubkey,
            password,
            log_n,
        } => accounts
            .export_encrypted(
                pubkey,
                password,
                log_n.unwrap_or(lava89_nips::nip49::DEFAULT_LOG_N),
                &crate::browser::random_bytes()?,
                &crate::browser::random_bytes()?,
            )
            .map(Some),
        _ => Err("unsupported"),
    }
}
