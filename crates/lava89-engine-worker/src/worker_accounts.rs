//! Commit account changes before exposing them; serialize mutations across ports.
use super::*;
use lava89_core::engine::wire::{Output as W, Session, actions::Action as A, queries::Config};
#[path = "worker_account_commit.rs"]
mod commit;
#[path = "worker_account_drafts.rs"]
mod draft_storage;
#[path = "worker_account_mutation.rs"]
mod mutation;
#[path = "worker_account_replacement.rs"]
pub(super) mod replacement;
pub(super) use commit::pump_accounts;
pub(super) fn configure_client_tag(h: &mut Host, config: &Config) {
    let enabled = config.client_tag.unwrap_or(true);
    let Some(account) = &config.client_tag_account else {
        h.engine.client_tag = enabled;
        return;
    };
    let exists = |key: &str| h.accounts.entries.iter().any(|entry| entry.pubkey == key);
    let preferences = &mut h.engine.client_tag_accounts;
    preferences.retain(|key, _| exists(key));
    if exists(account) {
        preferences.insert(account.clone(), enabled);
    }
}

pub(super) fn ready(h: &mut Host, id: u64, shared: bool) {
    private_lists::local_policy(h);
    h.scope.direct(id, &Session::ready(shared));
    let current = account_summary(h);
    // A new peer may see newer state before the next status turn. Force a
    // broadcast if its snapshot differs from what existing peers last received.
    if h.account_summary.as_ref() != Some(&current) {
        h.account_revision = u64::MAX;
        h.account_summary = None;
    }
    let (accounts, active) = current;
    h.scope.direct(id, &W::Accounts { accounts, active });
    pairing::send(h, id);
    h.scope.direct(id, &summary(h));
}
fn summary(h: &Host) -> W {
    W::Status {
        connected: h
            .engine
            .network
            .relays
            .values()
            .filter(|r| r.online)
            .count(),
        wanted: h.engine.network.relays.len(),
        offline: false,
    }
}
pub(super) fn status(host: &Rc<RefCell<Host>>) {
    let mut h = host.borrow_mut();
    if !h.loaded {
        return;
    }
    h.apply_relay_owner(false);
    private_lists::local_policy(&mut h);
    if h.account_revision != h.engine.store.revision() {
        broadcast_accounts(&mut h);
    }
    let value = (
        h.engine
            .network
            .relays
            .values()
            .filter(|r| r.online)
            .count(),
        h.engine.network.relays.len(),
    );
    if h.status != Some(value) {
        h.status = Some(value);
        for id in h.sessions.keys() {
            h.scope.direct(*id, &summary(&h));
        }
    }
    let now = h.time();
    replacement::expire(&mut h, now);
    let expired = h
        .discovery
        .iter()
        .filter(|(_, at)| now >= **at)
        .map(|(k, _)| k.clone())
        .collect::<Vec<_>>();
    for (id, req) in expired {
        h.discovery.remove(&(id, req.clone()));
        h.scope.direct(id, &Session::failure(req, "signer-missing"));
    }
}
pub(super) type AccountSummary = (Vec<serde_json::Value>, Option<String>);

fn account_summary(h: &Host) -> AccountSummary {
    let accounts=h.accounts.entries.iter().map(|a|{
        let author=lava89_core::engine::rows::author(&h.engine.store,&a.pubkey);
        let mut value = serde_json::json!({"author":lava89_core::engine::wire::note::author(&author),"signer":a.signer,"encrypted":a.encrypted(),"locked":a.locked(),"unread":lava89_core::engine::wire::unread_count(&h.engine,&a.pubkey),"unreadZap":lava89_core::engine::wire::unread_zap_evidence(&h.engine,&a.pubkey)});
        value["privateLists"]=serde_json::json!(h.engine.private_reads.policy_status(&h.engine.store,&a.pubkey));
        if let Some(list) = h.engine.write_relay_list(&a.pubkey) {
            value["writeRelays"] = serde_json::json!(list);
        }
        if h.engine.store.replaceable(&a.pubkey, 10050).is_some() {
            value["inbox"] = serde_json::json!(lava89_core::engine::dm::routing::inboxes(&h.engine.store, &a.pubkey).unwrap_or_default());
        }
        if let Some(record) = h.accounts.wallets.get(&a.pubkey) {
            let mut view = serde_json::json!({"name":record.name,"canBalance":record.capabilities.balance});
            if let Some(amount) = wallets::balance(h, &a.pubkey, record) {
                view["balanceMsat"] = serde_json::json!(amount);
            }
            value["wallet"] = view;
        }
        value
    }).collect();
    (accounts, h.accounts.active.clone())
}

/// One snapshot per broadcast, even with multiple attached pages. A newly
/// attached page still receives its initial snapshot through ready().
fn broadcast_accounts(h: &mut Host) {
    h.account_revision = h.engine.store.revision();
    if h.sessions.is_empty() {
        h.account_summary = None;
        return;
    }
    let summary = account_summary(h);
    if h.account_summary.as_ref() == Some(&summary) {
        return;
    }
    let output = W::Accounts {
        accounts: summary.0.clone(),
        active: summary.1.clone(),
    };
    h.account_summary = Some(summary);
    for id in h.sessions.keys() {
        h.scope.direct(*id, &output);
    }
}
