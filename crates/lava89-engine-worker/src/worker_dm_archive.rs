//! The archive owns finite relay pages and plaintext only while a reader requests it.
use super::*;

#[derive(Default)]
pub(super) struct State {
    pub(super) cutoffs: BTreeMap<String, u64>, // device accounts with visible archive views
    pub(super) errors: BTreeMap<String, &'static str>,
    pub(super) failures: BTreeMap<String, usize>,
}

pub(super) fn sync(h: &mut Host) {
    let visible: BTreeSet<_> =
        h.dm.views
            .iter()
            .filter(|((client, _), view)| {
                view.query.archive
                    && view.visible
                    && !h.dm.hidden.contains(client)
                    && h.accounts.require_signer(&view.query.account).is_ok()
            })
            .map(|(_, view)| view.query.account.clone())
            .collect();
    let active = h.dm.active(true);
    let now = h.time() / 1000;
    let state = &mut h.dm;
    let old = state.archive.cutoffs.len();
    state
        .archive
        .cutoffs
        .retain(|account, _| visible.contains(account));
    state
        .archive
        .errors
        .retain(|account, _| visible.contains(account));
    state
        .archive
        .failures
        .retain(|account, _| visible.contains(account));
    state.inbox.retain_archive(&visible);
    if old != state.archive.cutoffs.len() {
        state
            .attempted
            .retain(|(account, _, archive)| !*archive || visible.contains(account));
    }
    for account in active {
        if let std::collections::btree_map::Entry::Vacant(entry) =
            state.archive.cutoffs.entry(account)
        {
            entry.insert(now);
            state.last_scan = u64::MAX;
        }
    }
}

pub(super) fn failed(h: &mut Host, read: &dm::signers::Read, error: &'static str) {
    let account = read.account();
    if dm::signers::Failure::from_code(error).is_some() {
        h.dm.archive.errors.insert(account.into(), error);
        h.dm.attempted
            .remove(&(account.into(), read.event().into(), true));
    } else {
        let count = h.dm.archive.failures.entry(account.into()).or_default();
        *count = count.saturating_add(1);
    }
}
