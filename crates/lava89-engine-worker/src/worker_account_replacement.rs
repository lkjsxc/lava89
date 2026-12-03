//! A resolved signer stays in its requesting Worker session until approved or cancelled.
use super::*;
use lava89_core::engine::{
    accounts::Accounts,
    wire::{AccountReplacement, AccountReplacementNotice},
};
use lava89_protocol::remote::Remote;

pub(in crate::worker) enum Signer {
    Extension,
    Bunker(Remote),
    Paired(Remote),
}

pub(in crate::worker) struct Pending {
    token: String,
    pubkey: String,
    active: Option<String>,
    signer: Signer,
    not_before: u64,
    expires: u64,
}

fn clear(h: &mut Host, client: u64) -> Option<Pending> {
    let pending = h.account_store.replacements.remove(&client)?;
    h.scope.direct(
        client,
        &W::AccountReplacement(AccountReplacementNotice { replacement: None }),
    );
    Some(pending)
}

pub(in crate::worker) fn paired(h: &Host) -> bool {
    h.account_store
        .replacements
        .values()
        .any(|p| matches!(p.signer, Signer::Paired(_)))
}

pub(in crate::worker) fn clear_pairing(h: &mut Host) {
    let clients: Vec<_> = h
        .account_store
        .replacements
        .iter()
        .filter(|(_, p)| matches!(p.signer, Signer::Paired(_)))
        .map(|(id, _)| *id)
        .collect();
    for client in clients {
        clear(h, client);
    }
}

pub(super) fn expire(h: &mut Host, at: u64) {
    let clients: Vec<_> = h
        .account_store
        .replacements
        .iter()
        .filter(|(_, p)| {
            at >= p.expires || p.active != h.accounts.active || !h.accounts.has_local_key(&p.pubkey)
        })
        .map(|(id, _)| *id)
        .collect();
    for client in clients {
        clear(h, client);
    }
}

pub(in crate::worker) fn sign_in(
    next: &mut Accounts,
    caller: &bunker::Caller,
    pubkey: String,
    signer: Signer,
) -> Result<(), &'static str> {
    let host = caller.host.upgrade().ok_or("offline")?;
    let mut h = host.borrow_mut();
    let at = h.time();
    if !next.has_local_key(&pubkey) {
        return apply(next, pubkey, signer, at, false);
    }
    if !h.sessions.contains_key(&caller.client) {
        return Err("cancelled");
    }
    // The QR pairing must still be live when it is accepted.
    let expires = if matches!(signer, Signer::Paired(_)) {
        next.pending_pairing().ok_or("cancelled")?.expires_at()
    } else {
        at.saturating_add(300_000)
    };
    let not_before = at.saturating_add(5_000);
    if expires <= not_before {
        return Err("cancelled");
    }
    let token = lava89_nips::hex(&crate::browser::random_bytes::<16>()?);
    h.account_store.replacements.insert(
        caller.client,
        Pending {
            token: token.clone(),
            pubkey: pubkey.clone(),
            active: next.active.clone(),
            signer,
            not_before,
            expires,
        },
    );
    h.scope.direct(
        caller.client,
        &W::AccountReplacement(AccountReplacementNotice {
            replacement: Some(AccountReplacement { token, pubkey }),
        }),
    );
    Err("account-replacement")
}

pub(super) fn finish(
    next: &mut Accounts,
    caller: &bunker::Caller,
    token: &str,
    accept: bool,
) -> Result<(), &'static str> {
    let host = caller.host.upgrade().ok_or("offline")?;
    let mut h = host.borrow_mut();
    if !h
        .account_store
        .replacements
        .get(&caller.client)
        .is_some_and(|p| p.token == token)
    {
        return Err("cancelled");
    }
    let pending = clear(&mut h, caller.client).ok_or("cancelled")?;
    let at = h.time();
    if !accept {
        if let Signer::Paired(remote) = pending.signer
            && next
                .pending_pairing()
                .is_some_and(|p| remote.client().as_deref() == Some(p.client()))
        {
            next.pairing = None;
        }
        return Ok(());
    }
    if at < pending.not_before
        || at >= pending.expires
        || pending.active != next.active
        || !next.has_local_key(&pending.pubkey)
    {
        return Err("cancelled");
    }
    apply(next, pending.pubkey, pending.signer, at, true)
}

fn apply(
    next: &mut Accounts,
    pubkey: String,
    signer: Signer,
    at: u64,
    replace: bool,
) -> Result<(), &'static str> {
    match signer {
        Signer::Extension => {
            next.pairing = None;
            next.add_with_replacement("extension", Some(&pubkey), replace)
        }
        Signer::Bunker(remote) => {
            next.pairing = None;
            next.add_remote_with_replacement(pubkey, remote, replace)
        }
        Signer::Paired(remote) => next.finish_pairing_with_replacement(at, pubkey, remote, replace),
    }
}
