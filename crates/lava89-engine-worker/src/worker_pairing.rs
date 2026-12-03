//! One durable pending connection. Only a verified relay reply may enqueue the
//! internal finish mutation. Page suspension/detach never deletes the pending key.
use super::*;
use lava89_core::engine::{
    accounts::{
        pairing::{Pairing, View},
        secret::SecretText,
    },
    wire::{Output as W, actions::Action as A},
};
use lava89_protocol::remote::Remote;
#[path = "worker_pairing_input.rs"]
mod input;
pub(super) use input::{apply, detach, input, started};
#[derive(Default)]
pub(super) struct State {
    flight: Option<Flight>,
    owner: Option<u64>,
    confirmed: Option<Completion>,
    retry_at: u64,
    reported: Option<(String, u64, bool)>,
    #[cfg(feature = "harness")]
    pub(super) test_relays: Vec<String>,
}
enum Completion {
    Peer(u64, Remote),
    Account(u64, String, Remote),
}
struct Flight {
    client: String,
    owner: u64,
    controller: web_sys::AbortController,
}
pub(super) fn stop(h: &mut Host) {
    accounts::replacement::clear_pairing(h);
    if let Some(flight) = h.pairing.flight.take() {
        flight.controller.abort();
    }
    h.pairing.confirmed = None;
}
pub(super) fn send(h: &Host, id: u64) {
    let (phase, uri, expires_at) = match &h.accounts.pairing {
        Some(Pairing::Pending(p)) if p.live(h.time()) => (
            "waiting",
            p.uri().map(SecretText::new),
            Some(p.expires_at()),
        ),
        Some(_) => ("expired", None, None),
        None => ("idle", None, None),
    };
    h.scope.direct(
        id,
        &W::SignerPairing(View {
            phase,
            uri,
            expires_at,
        }),
    );
}
pub(super) fn committed(h: &mut Host) {
    let signature = match &h.accounts.pairing {
        Some(Pairing::Pending(p)) if p.live(h.time()) => {
            (p.client().to_owned(), p.expires_at(), p.bound())
        }
        Some(_) => ("expired".into(), 0, false),
        None => ("idle".into(), 0, false),
    };
    if h.pairing.reported.as_ref() != Some(&signature) {
        stop(h);
        h.pairing.retry_at = 0;
        h.pairing.reported = Some(signature);
        for id in h.sessions.keys() {
            send(h, *id);
        }
    }
}
fn enqueue(h: &mut Host, owner: u64, how: &str, client: String) {
    h.account_tasks.push((
        owner,
        format!("pairing-{how}-{client}"),
        A::AccountAdd {
            how: how.into(),
            key: Some(client),
        },
    ));
    h.wake();
}
pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let (pending, client, owner, signal, ms) = {
        let mut h = host.borrow_mut();
        if h.stopped || !h.loaded {
            return;
        }
        committed(&mut h);
        if h.account_store.state.expected().is_err() || accounts::replacement::paired(&h) {
            return;
        }
        let Some(pending) = h.accounts.pending_pairing() else {
            return;
        };
        let at = h.time();
        let client = pending.client().to_owned();
        // Expiration may be committed by any attached page; RPC authorization may not.
        let owner = h.pairing.owner.filter(|id| h.sessions.contains_key(id));
        if !pending.live(at) {
            if !h.account_busy
                && h.account_tasks.is_empty()
                && let Some(id) = h.sessions.keys().next().copied()
            {
                enqueue(&mut h, id, "pair-expire", client);
            }
            return;
        }
        let Some(owner) = owner else {
            return;
        };
        if h.pairing.flight.is_some()
            || h.pairing.confirmed.is_some()
            || h.pairing.retry_at > at
            || h.account_busy
            || !h.account_tasks.is_empty()
        {
            return;
        }
        let pending = pending.clone();
        let Ok(controller) = web_sys::AbortController::new() else {
            return;
        };
        let signal = controller.signal();
        h.pairing.flight = Some(Flight {
            client: client.clone(),
            owner,
            controller,
        });
        let ms = pending.expires_at().saturating_sub(at).min(300_000) as u32;
        (pending, client, owner, signal, ms)
    };
    let weak = Rc::downgrade(host);
    wasm_bindgen_futures::spawn_local(async move {
        let result = async {
            let remote = match pending.connected() {
                Some(remote) => remote,
                None => {
                    return crate::browser::remote_pairing::listen(&pending, ms, &signal)
                        .await
                        .map(|remote| Completion::Peer(owner, remote));
                }
            };
            let host = weak.upgrade().ok_or("offline")?;
            let remaining = pending
                .expires_at()
                .saturating_sub(host.borrow().time())
                .min(60_000) as u32;
            if remaining == 0 {
                return Err("cancelled");
            }
            let req = format!("pairing-lookup-{client}");
            let account = bunker::call(
                &host,
                &remote,
                bunker::Call {
                    client: owner,
                    account: None,
                    captured: None,
                    action_req: Some(&req),
                    method: "get_public_key",
                    ms: remaining,
                    private: false,
                    signal: Some(&signal),
                },
                vec![],
            )
            .await?;
            if !lava89_protocol::is_pubkey(&account) {
                return Err("rejected");
            }
            Ok(Completion::Account(owner, account, remote))
        }
        .await;
        let Some(host) = weak.upgrade() else {
            return;
        };
        let mut h = host.borrow_mut();
        if signal.aborted()
            || !h
                .pairing
                .flight
                .as_ref()
                .is_some_and(|f| f.client == client && f.owner == owner)
        {
            return;
        }
        h.pairing.flight = None;
        h.pairing.retry_at = h.time().saturating_add(2_000);
        if let Ok(confirmed) = result
            && h.accounts
                .pending_pairing()
                .is_some_and(|p| p.live(h.time()) && p.client() == client)
            && h.sessions.contains_key(&owner)
            && h.account_tasks.len() < 32
        {
            let how = if matches!(confirmed, Completion::Peer(..)) {
                "pair-accept"
            } else {
                "pair-finish"
            };
            h.pairing.confirmed = Some(confirmed);
            enqueue(&mut h, owner, how, client);
        }
    });
}
