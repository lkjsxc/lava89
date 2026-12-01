//! Shared initialization for dedicated and port-host Worker lifetimes.
use super::*;
impl Host {
    pub(super) fn new(scope: Sink) -> Self {
        let engine = initial_engine();
        let mut avatars = super::avatars::State::default();
        avatars.book.fetches = engine.network.fetches.clone();
        Self {
            engine,
            account_revision: 0,
            bootstrap_relays: vec![],
            relay_owner: None,
            upload_tasks: vec![],
            upload_control: Default::default(),
            upload_inflight: 0,
            relay_auth_jobs: Default::default(),
            dm: Default::default(),
            zaps: Default::default(),
            wallets: Default::default(),
            push: Default::default(),
            private_lists: Default::default(),
            public_cache: Default::default(),
            storage: Default::default(),
            avatars,
            bunker: Default::default(),
            pairing: Default::default(),
            napplets: Default::default(),
            server_checks: vec![],
            auth_next: 0,
            upload_auth: BTreeMap::new(),
            accounts: Default::default(),
            account_tasks: vec![],
            account_busy: false,
            account_store: Default::default(),
            discovery: BTreeMap::new(),
            loaded: false,
            startup: vec![],
            sign_trace: Default::default(),
            status: None,
            sessions: BTreeMap::new(),
            scope,
            sockets: BTreeMap::new(),
            schedule: scheduler::Schedule::default(),
            db: None,
            next_persist: 0,
            publication_persisted: 0,
            note_outbox: Default::default(),
            quality_persisted: 0,
            flushing: false,
            retention_due: true,
            stopped: false,
            clock_offset: 0,
            preview_probed: false,
            preview_busy: false,
            identity_inflight: 0,
            identity_attempts: BTreeMap::new(),
        }
    }
}
