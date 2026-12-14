//! Bounded NIP-78 effects for local and capability-gated extension signers.
use super::*;
use lava89_core::engine::{
    sync::{self, Record, Request},
    wire::{Input as I, Output as O},
};
use wasm_bindgen_futures::spawn_local;
use web_sys::{AbortController, AbortSignal};
#[path = "worker_sync_effect.rs"]
mod effect;
#[path = "worker_sync_socket.rs"]
mod network;
#[path = "worker_sync_signer.rs"]
mod signer;
use network::Exchange;

type Key = (u64, String);
struct Job {
    key: Key,
    account: String,
    operation: Request,
    signal: AbortSignal,
}
#[derive(Default)]
pub(super) struct State {
    active: BTreeMap<Key, (String, AbortController)>, // at most eight live or settling jobs
    ready: Vec<Job>,
    ledger: sync::Ledger,
    // At most one signed proposal per active job. Retire on abort or timeout.
    checkpoints: BTreeMap<Key, (String, js_sys::Function)>,
    signer_calls: BTreeMap<Key, js_sys::Function>, // one per live job
}
impl State {
    pub(super) fn cancel_client(&self, client: Option<u64>) {
        for ((id, _), (_, controller)) in &self.active {
            if client.is_none_or(|target| target == *id) {
                controller.abort();
            }
        }
    }
}
fn allowed(h: &Host, client: u64, account: &str) -> bool {
    !h.stopped
        && h.sessions.contains_key(&client)
        && h.accounts.active.as_deref() == Some(account)
        && h.accounts
            .entries
            .iter()
            .any(|a| a.pubkey == account && matches!(a.signer.as_str(), "local" | "extension"))
        && h.accounts.require_signer(account).is_ok()
}
fn reply(h: &Host, key: Key, status: &str, records: Vec<Record>) {
    h.scope.direct(
        key.0,
        &O::SyncResult(lava89_core::engine::sync::ResultMessage {
            req: key.1,
            status: status.into(),
            records,
        }),
    );
}
pub(super) fn input(h: &mut Host, client: u64, input: &I) -> bool {
    if let I::SyncSignerReply { call, value, error } = input {
        signer::receive(h, client, call, value.as_deref(), error.as_deref());
        return true;
    }
    if let I::SyncPersisted(reply) = input {
        let key = (client, reply.req.clone());
        if let Some((id, resolve)) = h.record_sync.checkpoints.get(&key)
            && id == &reply.id
        {
            let _ = resolve.call1(&JsValue::NULL, &reply.saved.into());
        }
        return true;
    }
    let I::SyncRequest(sync::JobRequest {
        req,
        account,
        operation,
    }) = input
    else {
        if matches!(input, I::SyncCancel) {
            h.record_sync.cancel_client(Some(client));
            return true;
        }
        return false;
    };
    let key = (client, req.clone());
    if req.len() > 64 || h.record_sync.active.contains_key(&key) {
        return true;
    }
    if !allowed(h, client, account) {
        reply(h, key, "unsupported", vec![]);
        return true;
    }
    if h.record_sync.active.len() >= 8
        || (h
            .accounts
            .entries
            .iter()
            .any(|a| a.pubkey == *account && a.signer == "extension")
            && h.record_sync
                .active
                .values()
                .any(|(owner, signal)| owner == account && !signal.signal().aborted()))
    {
        reply(h, key, "busy", vec![]);
        return true;
    }
    let operation = match operation {
        Request::Read { tags, known }
            if !tags.is_empty()
                && tags.len() <= sync::MAX_TAGS
                && known.len() <= sync::MAX_TAGS
                && tags.iter().all(|t| sync::valid_tag(t)) =>
        {
            let mut tags = tags.clone();
            tags.sort();
            tags.dedup();
            let known = known
                .iter()
                .filter(|(tag, id)| tags.contains(tag) && valid_revision_id(id))
                .map(|(tag, id)| (tag.clone(), id.clone()))
                .collect();
            Request::Read { tags, known }
        }
        Request::Write {
            tag,
            content,
            after,
            intent_at,
        } if sync::valid_tag(tag) => Request::Write {
            tag: tag.clone(),
            content: content.clone(),
            after: after
                .as_ref()
                .filter(|revision| valid_revision_id(&revision.id))
                .cloned(),
            intent_at: *intent_at,
        },
        _ => {
            reply(h, key, "rejected", vec![]);
            return true;
        }
    };
    let Ok(controller) = AbortController::new() else {
        reply(h, key, "offline", vec![]);
        return true;
    };
    h.record_sync.ready.push(Job {
        key: key.clone(),
        account: account.clone(),
        operation,
        signal: controller.signal(),
    });
    h.record_sync
        .active
        .insert(key, (account.clone(), controller));
    true
}

pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let ready = {
        let mut h = host.borrow_mut();
        for ((client, _), (account, controller)) in &h.record_sync.active {
            if !allowed(&h, *client, account) {
                controller.abort();
            }
        }
        std::mem::take(&mut h.record_sync.ready)
    };
    for job in ready {
        let weak = Rc::downgrade(host);
        spawn_local(async move {
            let Some(host) = weak.upgrade() else {
                return;
            };
            let result = effect::execute(&host, &job).await;
            let mut h = host.borrow_mut();
            h.record_sync.active.remove(&job.key);
            if !job.signal.aborted() && allowed(&h, job.key.0, &job.account) {
                match result {
                    Ok((status, records)) => reply(&h, job.key, status, records),
                    Err(code) => reply(&h, job.key, code, vec![]),
                }
            }
        });
    }
}
fn check(h: &Host, job: &Job) -> Result<(), &'static str> {
    if job.signal.aborted() || !allowed(h, job.key.0, &job.account) {
        Err("cancelled")
    } else {
        Ok(())
    }
}

fn valid_revision_id(id: &str) -> bool {
    id.len() == 64 && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}
