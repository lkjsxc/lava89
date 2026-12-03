//! Account-bound, finite wallet watcher; no decrypted proof state on the wire.
use super::*;
use lava89_core::engine::wire::{Input as I, Output as O};
use serde_json::{Value, json};
use web_sys::{AbortController, AbortSignal};
#[path = "worker_native_wallet_socket.rs"]
mod network;
#[path = "worker_native_wallet_read.rs"]
mod read;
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
        self.generation = self.generation.wrapping_add(1);
    }
}
fn empty(account: Option<&str>, phase: &str, error: Option<&str>) -> Value {
    let mut v = json!({"phase":phase,"setup":"unknown","discovery":"loading","mints":[],"activity":[],
        "nutzapInfo":{"phase":"missing","mints":[],"relays":[]},"operations":[]});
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
    if let Some(id) = &h.native_wallet.refresh {
        state["operations"] =
            json!([{"id":id,"type":"refresh","phase":"discovering","retryable":false}]);
    }
    h.native_wallet.state = Some(state.clone());
    broadcast(h, &state);
    h.wake();
}
#[path = "worker_native_wallet_input.rs"]
mod input;
pub(super) use input::input;
pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let next = {
        let mut h = host.borrow_mut();
        reconcile(&mut h);
        if h.native_wallet.state.is_none()
            && let Some(((client, _), account)) = h.native_wallet.watches.first_key_value()
        {
            let (client, account) = (*client, account.clone());
            start(&mut h, client, &account);
        }
        h.native_wallet.ready.take()
    };
    if let Some(job) = next {
        let weak = Rc::downgrade(host);
        wasm_bindgen_futures::spawn_local(async move {
            let Some(host) = weak.upgrade() else { return };
            let result = read::execute(&host, &job).await;
            let mut h = host.borrow_mut();
            if check(&h, &job).is_err() {
                return;
            }
            let mut state = result.unwrap_or_else(|error| {
                empty(
                    Some(&job.account),
                    "failed",
                    Some(match error {
                        "signer-refused" | "signer-missing" | "signer-timeout" | "unsupported"
                        | "offline" => error,
                        _ => "network",
                    }),
                )
            });
            if let Some(id) = h.native_wallet.refresh.take() {
                let failed = state["phase"] == "failed";
                state["operations"] = json!([{"id":id,"type":"refresh","phase":if failed {"failed"} else {"complete"},"retryable":false}]);
            }
            h.native_wallet.job = None;
            h.native_wallet.state = Some(state.clone());
            broadcast(&h, &state);
        });
    }
}
