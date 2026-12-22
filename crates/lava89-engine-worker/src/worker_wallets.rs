//! Wallet RPC is isolated from author signing and ordinary relay publication.
use super::*;
use crate::browser::{wallet_crypto, wallet_relay};
use lava89_core::engine::{
    accounts::wallet::WalletRecord,
    wire::{Input as I, Session, actions::Action as A},
    zaps::InvoiceBatch,
};
use lava89_nips::nwc::{Connection, Method, Reply};
use web_sys::{AbortController, AbortSignal, IdbDatabase};
#[path = "worker_wallet_rpc.rs"]
mod effects;
pub(super) use effects::pump;
#[path = "worker_wallet_connect.rs"]
mod connection;
pub(super) use connection::connect;

#[derive(Default)]
pub(super) struct State {
    pending: Vec<(Task, Method)>,
    flights: BTreeMap<(u64, String), (Owner, AbortController)>,
    grants: BTreeMap<GrantKey, Grant>, // 128 available or consumed grants
    balances: BTreeMap<String, ([u8; 12], u64)>, // one balance per device account
}
type GrantKey = (u64, String, String);
#[derive(Clone)]
struct Owner {
    account: String,
    nonce: [u8; 12],
    authority: u64,
}
struct Task {
    client: u64,
    req: String,
    owner: Owner,
    expires: u64,
    payment: Option<(GrantKey, String)>,
}
struct Grant {
    owner: Owner,
    expires: u64,
    invoice: crate::wallet_grant::Grant,
}

fn owner(h: &Host, account: &str) -> Option<Owner> {
    if h.accounts.active.as_deref() != Some(account) {
        return None;
    }
    h.accounts.require_signer(account).ok()?;
    let signer = h
        .accounts
        .entries
        .iter()
        .find(|entry| entry.pubkey == account)?;
    let wallet = h.accounts.wallets.get(account)?;
    Some(Owner {
        account: account.into(),
        authority: signer.authority(),
        nonce: wallet.nonce,
    })
}
fn valid(h: &Host, expected: &Owner) -> bool {
    owner(h, &expected.account)
        .is_some_and(|live| live.nonce == expected.nonce && live.authority == expected.authority)
}
pub(super) fn remember(h: &mut Host, client: u64, account: &str, batch: &InvoiceBatch) {
    let Some(owner) = owner(h, account) else {
        return;
    };
    let now = h.time() / 1000;
    h.wallets.grants.retain(|_, grant| grant.expires > now);
    for invoice in &batch.invoices {
        if h.wallets.grants.len() >= 128 {
            break;
        }
        h.wallets
            .grants
            .entry((
                client,
                invoice.request_id.clone(),
                invoice.payment_hash.clone(),
            ))
            .or_insert_with(|| Grant {
                owner: owner.clone(),
                expires: invoice.expires_at,
                invoice: crate::wallet_grant::Grant::new(invoice.invoice.clone()),
            });
    }
}
pub(super) fn balance(h: &Host, account: &str, record: &WalletRecord) -> Option<u64> {
    h.wallets
        .balances
        .get(account)
        .filter(|(nonce, _)| nonce == &record.nonce)
        .map(|(_, amount)| *amount)
}
pub(super) fn input(h: &mut Host, client: u64, input: &I) -> bool {
    if let I::ZapClose { req } = input {
        if let Some(index) = h
            .wallets
            .pending
            .iter()
            .position(|(task, _)| task.client == client && task.req == *req)
        {
            h.wallets.pending.remove(index);
            h.scope.direct(client, &Session::cancelled(req.clone()));
            return true;
        }
        if let Some((_, stop)) = h.wallets.flights.get(&(client, req.clone())) {
            stop.abort();
            return true;
        }
    }
    let I::Act { req, action } = input else {
        return false;
    };
    let (account, payment) = match action {
        A::WalletPay {
            account,
            request_id,
            payment_hash,
        } => (account, Some((request_id, payment_hash))),
        A::WalletBalance { account } => (account, None),
        _ => return false,
    };
    let admitted = (|| {
        let now = h.time() / 1000;
        let mut expires = now + 15;
        let owner = owner(h, account).ok_or("wallet-unavailable")?;
        if h.wallets.pending.len() + h.wallets.flights.len() >= 4 {
            return Err("too-large");
        }
        if h.wallets.flights.contains_key(&(client, req.clone()))
            || h.wallets
                .pending
                .iter()
                .any(|(task, _)| task.client == client && task.req == *req)
        {
            return Ok(());
        }
        let mut paying = None;
        let method = if let Some((request, payment_hash)) = payment {
            if request.len() != 64 {
                return Err("rejected");
            }
            let hash = lava89_nips::unhex(payment_hash).map_err(|_| "rejected")?;
            let key = (client, request.clone(), payment_hash.clone());
            let grant = h.wallets.grants.get_mut(&key).ok_or("wallet-uncertain")?;
            if grant.owner.account != *account
                || grant.owner.nonce != owner.nonce
                || grant.owner.authority != owner.authority
            {
                return Err("wallet-unavailable");
            }
            if grant.expires <= now {
                return Err("wallet-unavailable");
            }
            expires = grant.expires;
            let invoice = grant.invoice.take().ok_or("wallet-uncertain")?;
            paying = Some((key, invoice.clone()));
            Method::Pay { invoice, hash }
        } else {
            if !h
                .accounts
                .wallets
                .get(account)
                .is_some_and(|wallet| wallet.capabilities.balance)
            {
                return Err("wallet-unavailable");
            }
            Method::Balance
        };
        h.wallets.pending.push((
            Task {
                client,
                req: req.clone(),
                owner,
                expires,
                payment: paying,
            },
            method,
        ));
        Ok(())
    })();
    if let Err(code) = admitted {
        h.scope.direct(client, &Session::failure(req.clone(), code));
    }
    true
}

fn failed(h: &mut Host, task: &mut Task, code: &str) {
    if let Some((key, invoice)) = task.payment.take()
        && let Some(grant) = h.wallets.grants.get_mut(&key)
    {
        grant.invoice.failed(invoice, code);
    }
}
pub(super) fn sync(h: &mut Host) {
    for (_, (_, controller)) in h.wallets.flights.iter().filter(|((id, _), (owner, _))| {
        h.stopped || !h.sessions.contains_key(id) || !valid(h, owner)
    }) {
        controller.abort();
    }
    let now = h.time() / 1000;
    let grants = std::mem::take(&mut h.wallets.grants);
    h.wallets.grants = grants
        .into_iter()
        .filter(|((id, _, _), grant)| {
            !h.stopped
                && h.sessions.contains_key(id)
                && grant.expires > now
                && valid(h, &grant.owner)
        })
        .collect();
    h.wallets.balances.retain(|account, (nonce, _)| {
        h.accounts
            .wallets
            .get(account)
            .is_some_and(|record| record.nonce == *nonce)
    });
}
pub(super) fn detach(h: &mut Host, client: u64) {
    h.wallets.grants.retain(|(id, _, _), _| *id != client);
    h.wallets.pending.retain(|(task, _)| task.client != client);
    for ((id, _), (_, stop)) in &h.wallets.flights {
        if *id == client {
            stop.abort();
        }
    }
}
pub(super) fn stop(h: &mut Host) {
    h.wallets.pending.clear();
    h.wallets.grants.clear();
    for (_, (_, stop)) in std::mem::take(&mut h.wallets.flights) {
        stop.abort();
    }
}
