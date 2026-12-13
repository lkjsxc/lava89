//! The host supplies account authority and directs every state to one port.
use super::*;
use lava89_core::engine::{
    accounts::Accounts,
    check::{Checks, Error, Fetch, Start},
    wire::Output as Wire,
};
use web_sys::AbortController;

#[derive(Default)]
pub(super) struct State {
    jobs: Checks,
    // Both collections share the two live HTTP permits in Checks.
    queued: Vec<Fetch>,
    running: BTreeMap<u64, (u64, AbortController)>,
}

impl State {
    fn prune(&mut self) {
        self.queued.retain(|f| self.jobs.live(f.client, f.token));
        self.running.retain(|client, (token, controller)| {
            let live = self.jobs.live(*client, *token);
            if !live {
                controller.abort();
            }
            live
        });
    }

    pub(super) fn close(&mut self, client: u64, req: &str) {
        self.jobs.close(client, req);
        self.prune();
    }

    pub(super) fn hide(&mut self, client: u64) {
        self.jobs.hide(client);
        self.prune();
    }

    pub(super) fn detach(&mut self, client: u64) {
        self.jobs.detach(client);
        self.prune();
    }

    pub(super) fn reset(&mut self) {
        self.jobs.reset();
        self.prune();
    }
}

pub(super) fn reconcile(h: &mut Host, next: Option<&Accounts>) {
    let at = h.time();
    let replies = h.checks.jobs.reconcile(
        &h.accounts,
        next.unwrap_or(&h.accounts),
        &h.account_store.state,
        at,
    );
    h.checks.prune();
    for (client, reply) in replies {
        if h.sessions.contains_key(&client) {
            h.scope.direct(client, &Wire::CheckState(reply));
        }
    }
}

fn reader(h: &Host, client: u64) -> Option<String> {
    if h.stopped
        || !h.loaded
        || h.action_detaches.contains(&client)
        || !h.sessions.contains_key(&client)
        || h.account_store.state.expected().is_err()
    {
        return None;
    }
    let key = h.accounts.active.as_deref()?;
    h.accounts.entries.iter().find(|a| a.pubkey == key)?;
    lava89_nips::lnurl::public_key(key).ok()?;
    Some(key.into())
}

pub(super) fn start(h: &mut Host, client: u64, start: Start) {
    if !h.sessions.contains_key(&client) {
        return;
    }
    let viewer = reader(h, client);
    let at = h.time();
    let answer = h
        .checks
        .jobs
        .start(client, start, viewer.as_deref(), &h.engine, at);
    h.checks.prune();
    if let Some((reply, fetch)) = answer {
        h.scope.direct(client, &Wire::CheckState(reply));
        h.checks.queued.extend(fetch);
    }
}

pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let queued = std::mem::take(&mut host.borrow_mut().checks.queued);
    for fetch in queued {
        let controller = AbortController::new().ok();
        if let Some(controller) = controller.as_ref() {
            host.borrow_mut()
                .checks
                .running
                .insert(fetch.client, (fetch.token, controller.clone()));
        }
        let weak = Rc::downgrade(host);
        wasm_bindgen_futures::spawn_local(async move {
            let Some(at) = weak.upgrade().map(|h| h.borrow().time()) else {
                return;
            };
            let ms = fetch.deadline.saturating_sub(at).min(10_000) as u32;
            let response = match controller {
                _ if ms == 0 => Err(Error::Timeout),
                Some(controller) => {
                    crate::browser::http_public::check(&fetch.url, ms, &controller.signal()).await
                }
                None => Err(Error::FetchBlockedOrNetwork),
            };
            if let Some(host) = weak.upgrade() {
                let h = &mut *host.borrow_mut();
                let viewer = reader(h, fetch.client);
                let now = h.time();
                if let Some(reply) =
                    h.checks
                        .jobs
                        .finish(&fetch, response, viewer.as_deref(), &h.engine, now)
                {
                    h.scope.direct(fetch.client, &Wire::CheckState(reply));
                }
                h.checks.prune();
            }
        });
    }
}
