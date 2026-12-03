//! Account-bound, finite wallet watcher; no decrypted proof state on the wire.
use super::*;
use lava89_core::engine::wire::{Input as I, Output as O};
use serde_json::{Value, json};
use web_sys::{AbortController, AbortSignal};
#[path = "worker_native_wallet_incoming.rs"]
mod incoming;
#[path = "worker_native_wallet_deposit.rs"]
mod deposit;
#[path = "worker_native_wallet_journal.rs"]
mod journal;
#[path = "worker_native_wallet_mint.rs"]
mod mint;
#[path = "worker_native_wallet_socket.rs"]
mod network;
#[path = "worker_native_wallet_publish.rs"]
mod publication;
#[path = "worker_native_wallet_read.rs"]
mod read;
#[path = "worker_native_wallet_receive.rs"]
mod receive;
#[path = "worker_native_wallet_recovery.rs"]
mod recovery;
#[path = "worker_native_wallet_send.rs"]
mod send;
#[path = "worker_native_wallet_setup.rs"]
mod setup;
#[path = "worker_native_wallet_setup_progress.rs"]
mod setup_progress;
#[path = "worker_native_wallet_setup_signer.rs"]
mod setup_signer;
#[path = "worker_native_wallet_swap.rs"]
mod swap;
type Key = (u64, String);
struct Job {
    client: u64,
    account: String,
    authority: u64,
    generation: u64,
    signal: AbortSignal,
}
#[derive(Default)]
pub(super) struct State {
    watches: BTreeMap<Key, String>,
    job: Option<(Job, AbortController)>,
    ready: Option<Job>,
    generation: u64,
    state: Option<Value>,
    scope: Option<(String, u64)>,
    refresh: Option<String>,
    approval: Option<setup::Approval>,
    setup_request: Option<setup::Request>,
    redeem_request: Option<receive::Request>,
    poll_at: Option<u64>,
    polls: u8,
}
impl State {
    pub(super) fn cancel_client(&mut self, client: Option<u64>) {
        self.watches
            .retain(|(id, _), _| client.is_some_and(|c| c != *id));
        if self
            .job
            .as_ref()
            .is_some_and(|(job, _)| client.is_none_or(|c| c == job.client))
            || self.watches.is_empty()
        {
            self.cancel();
        }
    }
    fn cancel(&mut self) {
        if let Some((_, abort)) = self.job.take() {
            abort.abort();
        }
        self.ready = None;
        self.state = None;
        self.scope = None;
        self.refresh = None;
        self.approval = None;
        self.setup_request = None;
        self.redeem_request = None;
        self.poll_at = None;
        self.polls = 0;
        self.generation = self.generation.wrapping_add(1);
    }
}
fn empty(account: Option<&str>, phase: &str, error: Option<&str>) -> Value {
    let mut v = json!({"phase":phase,"setup":"unknown","discovery":"loading","mints":[],"activity":[],
        "nutzapInfo":{"phase":"missing","mints":[],"relays":[]},"operations":[],"incoming":[]});
    if let Some(account) = account {
        v["account"] = json!(account);
    }
    if let Some(error) = error {
        v["error"] = json!(error);
    }
    v
}
fn authority(h: &Host, client: u64, account: &str) -> Option<u64> {
    if h.stopped
        || !h.sessions.contains_key(&client)
        || h.accounts.active.as_deref() != Some(account)
        || h.accounts.require_signer(account).is_err()
    {
        return None;
    }
    h.accounts
        .entries
        .iter()
        .find(|a| {
            a.pubkey == account && (a.signer == "local" || h.accounts.remote(account).is_some())
        })
        .map(|a| a.authority())
}
fn check(h: &Host, job: &Job) -> Result<(), &'static str> {
    if job.signal.aborted()
        || h.native_wallet.generation != job.generation
        || authority(h, job.client, &job.account) != Some(job.authority)
    {
        Err("offline")
    } else {
        Ok(())
    }
}
fn reconcile(h: &mut Host) {
    let scope_valid =
        h.native_wallet
            .scope
            .as_ref()
            .is_none_or(|(account, epoch)| {
                h.native_wallet.watches.iter().any(|((client, _), a)| {
                    a == account && authority(h, *client, a) == Some(*epoch)
                })
            });
    let stale: Vec<_> = h
        .native_wallet
        .watches
        .iter()
        .filter(|((client, _), account)| authority(h, *client, account).is_none() || !scope_valid)
        .map(|(k, _)| k.clone())
        .collect();
    for key in stale {
        reply(h, &key, empty(None, "signed-out", None));
        h.native_wallet.watches.remove(&key);
    }
    if h.native_wallet.approval.as_ref().is_some_and(|a| {
        !h.native_wallet
            .watches
            .keys()
            .any(|(client, _)| *client == a.client)
    }) {
        h.native_wallet.approval = None;
        if let Some(mut state) = h.native_wallet.state.take() {
            state["operations"] = json!([]);
            broadcast(h, &state);
            h.native_wallet.state = Some(state);
        }
    }
    let invalid_job = h.native_wallet.job.as_ref().is_some_and(|(job, _)| {
        check(h, job).is_err()
            || !h
                .native_wallet
                .watches
                .iter()
                .any(|((client, _), a)| *client == job.client && a == &job.account)
    });
    if !scope_valid
        || invalid_job
        || (h.native_wallet.scope.is_some() && h.native_wallet.watches.is_empty())
    {
        h.native_wallet.cancel();
    }
}
fn reply(h: &Host, key: &Key, state: Value) {
    h.scope.direct(
        key.0,
        &O::WalletState {
            req: key.1.clone(),
            state,
        },
    );
}
fn broadcast(h: &Host, state: &Value) {
    for key in h.native_wallet.watches.keys() {
        reply(h, key, state.clone());
    }
}
fn start(h: &mut Host, client: u64, account: &str) {
    let Some(authority) = authority(h, client, account) else {
        return;
    };
    let Ok(abort) = AbortController::new() else {
        return;
    };
    let generation = h.native_wallet.generation;
    h.native_wallet.scope = Some((account.into(), authority));
    let job = Job {
        client,
        account: account.into(),
        authority,
        generation,
        signal: abort.signal(),
    };
    h.native_wallet.ready = Some(Job {
        signal: job.signal.clone(),
        ..job
    });
    h.native_wallet.job = Some((
        Job {
            client,
            account: account.into(),
            authority,
            generation,
            signal: abort.signal(),
        },
        abort,
    ));
    let mut state = empty(Some(account), "loading", None);
    // An automatic status check must not remove a payable invoice from the view.
    if h.native_wallet.polls > 0
        && let Some(prior) = &h.native_wallet.state
    {
        state = prior.clone();
    }
    if let Some(id) = &h.native_wallet.refresh {
        state["operations"] =
            json!([{"id":id,"type":"refresh","phase":"discovering","retryable":false}]);
    }
    if let Some(request) = &h.native_wallet.setup_request {
        state = request.base.clone();
        state["operations"] =
            json!([{"id":request.id,"type":"setup","phase":"checking","retryable":false}]);
    }
    if let Some(request) = &h.native_wallet.redeem_request {
        state = request.base.clone();
        if request.kind() == "check" && state["operations"][0]["quote"].is_object() {
            state["operations"][0]["id"] = json!(request.id);
            state["operations"][0]["phase"] = json!("checking");
        } else {
            let mut op = json!({"id":request.id,"type":request.kind(),"phase":"checking","retryable":false});
            if let Some(event) = request.event() {
                op["event"] = json!(event);
            }
            state["operations"] = json!([op]);
        }
    }
    h.native_wallet.state = Some(state.clone());
    broadcast(h, &state);
    h.wake();
}
#[path = "worker_native_wallet_input.rs"]
mod input;
pub(super) use input::input;
#[path = "worker_native_wallet_pump.rs"]
mod pump;
pub(super) use pump::pump;
