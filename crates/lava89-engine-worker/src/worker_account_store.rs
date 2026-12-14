//! Owned account storage lifetimes. Conflicts do not reconcile session authority.
use super::*;
use lava89_core::engine::account_storage;
#[derive(Default)]
pub(super) struct State {
    pub state: account_storage::State,
    pub retry_open: bool,
    pub opening: Option<web_sys::AbortController>,
    pub committing: Option<(u64, web_sys::AbortController)>,
    // At most one pending signer per connected page. Cleared on detach, expiry or decision.
    pub replacements: BTreeMap<u64, accounts::replacement::Pending>,
}
pub(super) fn stop(h: &mut Host) {
    h.account_store.replacements.clear();
    if let Some(controller) = h.account_store.opening.take() {
        controller.abort();
    }
    if let Some((_, controller)) = h.account_store.committing.take() {
        controller.abort();
    }
}
pub(super) fn detach(h: &mut Host, client: u64) {
    h.account_store.replacements.remove(&client);
    pairing::detach(h, client);
    h.account_tasks.retain(|(id, _, _)| *id != client);
    h.startup.retain(|(id, _, _)| *id != client);
    if h.account_store
        .committing
        .as_ref()
        .is_some_and(|(id, _)| *id == client)
        && let Some((_, controller)) = h.account_store.committing.take()
    {
        controller.abort();
    }
}
