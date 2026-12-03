use super::*;
use lava89_core::engine::{
    accounts::Accounts,
    wire::{Input as I, Session},
};
use lava89_protocol::remote::pairing::RELAYS;
/// Resume claims an unowned pairing. Starting it explicitly transfers ownership.
pub(in crate::worker) fn watch(h: &mut Host, id: u64) {
    if h.pairing
        .owner
        .is_none_or(|owner| !h.sessions.contains_key(&owner))
    {
        h.pairing.owner = Some(id);
        h.wake();
    }
}
pub(in crate::worker) fn started(h: &mut Host, id: u64) {
    if h.pairing.owner != Some(id) {
        stop(h);
        h.pairing.owner = Some(id);
        h.pairing.retry_at = 0;
    }
}
pub(in crate::worker) fn detach(h: &mut Host, id: u64) {
    if h.pairing.owner == Some(id) {
        stop(h);
        h.pairing.owner = None;
    }
}
pub(in crate::worker) fn input(h: &mut Host, id: u64, input: &I) -> bool {
    match input {
        I::SignerPairingWatch => {
            watch(h, id);
            send(h, id);
            true
        }
        I::Act {
            req,
            action: A::AccountAdd { how, .. },
        } if matches!(how.as_str(), "pair-accept" | "pair-finish" | "pair-expire") => {
            h.scope
                .direct(id, &Session::failure(req.clone(), "unsupported"));
            true
        }
        I::Act {
            action: A::AccountAdd { how, .. },
            ..
        } if how == "pair-cancel" && h.account_tasks.len() < 32 => {
            // Cancellation wins over any uncommitted queued finish, even from another page.
            stop(h);
            h.account_tasks.retain(|(_, _, action)| !matches!(action, A::AccountAdd { how, .. } if matches!(how.as_str(), "pair-accept" | "pair-finish")));
            false
        }
        _ => false,
    }
}
pub(in crate::worker) fn apply(
    next: &mut Accounts,
    caller: &bunker::Caller,
    how: &str,
    key: Option<&str>,
) -> Result<(), &'static str> {
    let host = caller.host.upgrade().ok_or("offline")?;
    let mut h = host.borrow_mut();
    let at = h.time();
    match how {
        "pair-start" => {
            #[allow(unused_mut)]
            let mut relays = RELAYS.iter().map(|r| (*r).into()).collect();
            #[cfg(feature = "harness")]
            if !h.pairing.test_relays.is_empty() {
                relays = h.pairing.test_relays.clone();
            }
            next.begin_pairing(at, relays)
        }
        "pair-cancel" => {
            next.pairing = None;
            Ok(())
        }
        "pair-expire" => {
            next.expire_pairing(at);
            Ok(())
        }
        "pair-accept" => {
            let Some(Completion::Peer(owner, remote)) = h.pairing.confirmed.take() else {
                return Err("cancelled");
            };
            if owner != caller.client || remote.client().as_deref() != key {
                return Err("cancelled");
            }
            next.accept_pairing(at, remote)
        }
        "pair-finish" => {
            let Some(Completion::Account(owner, account, remote)) = h.pairing.confirmed.take()
            else {
                return Err("cancelled");
            };
            if owner != caller.client || remote.client().as_deref() != key {
                return Err("cancelled");
            }
            drop(h);
            accounts::replacement::sign_in(
                next,
                caller,
                account,
                accounts::replacement::Signer::Paired(remote),
            )
        }
        _ => Err("unsupported"),
    }
}
