use super::{
    Service, config, now,
    policy::{self, Notice, Payload, WAIT},
    relay::{self, Delivery, Lane, MAX_CONNECTIONS, MAX_RELAYS, Plan},
    store::Device,
};
use lkjstr_protocol::{NostrEvent, compare_events_desc, parse_relay_list_suggestions};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Arc, Weak},
    time::Duration,
};
use tokio::{
    sync::{mpsc, watch},
    task::JoinHandle,
    time,
};

#[path = "watcher_batches.rs"]
mod batches;
#[path = "watcher_routes.rs"]
mod routes;

const MAX_PROFILES: usize = 512;

#[derive(Default)]
struct Account {
    devices: Vec<Device>,
    routes: Option<(NostrEvent, Vec<String>)>,
    inbox: Option<(NostrEvent, Vec<String>)>,
    mute: Option<NostrEvent>,
}

struct Profile {
    relay: String,
    deadline: u64,
    fetching: bool,
    name: Option<(NostrEvent, String)>,
}

struct Socket {
    plan: watch::Sender<Plan>,
    task: JoinHandle<()>,
}

impl Drop for Socket {
    fn drop(&mut self) {
        self.task.abort();
    }
}

#[derive(Default)]
struct Watcher {
    // <=500 accounts, five devices per account; relay tasks <=64.
    accounts: BTreeMap<String, Account>,
    sockets: BTreeMap<String, Socket>,
    // One bucket per account and event kind, with at most five devices.
    buckets: BTreeMap<(String, u64), Bucket>,
    profiles: BTreeMap<String, Profile>,
    changed: bool,
}

struct Bucket {
    end: u64,
    devices: BTreeMap<i64, Batch>,
}

struct Batch {
    first: Arc<Notice>,
    count: u32,
}

pub(super) async fn run(service: Weak<Service>, mut updates: watch::Receiver<()>) {
    let (send, mut frames) = mpsc::channel(128);
    let (deliver, out) = mpsc::channel(1024);
    let deliveries = tokio::spawn(batches::deliveries(service.clone(), out));
    let mut watcher = Watcher::default();
    let mut clock = time::interval(Duration::from_millis(500));
    let mut reload = true;
    loop {
        tokio::select! {
            change = updates.changed() => {
                if change.is_err() { break; }
                reload = true;
            }
            frame = frames.recv() => {
                let (Some(service), Some(frame)) = (service.upgrade(), frame) else { break };
                watcher.receive(&service, frame);
            }
            _ = clock.tick() => {
                let Some(service) = service.upgrade() else { break };
                if reload {
                    watcher.reload(&service);
                    reload = false;
                }
                let at = now();
                watcher.flush(&service, at, &deliver);
                if watcher.profiles.values_mut().any(|p| p.fetching && p.deadline <= at) {
                    for p in watcher.profiles.values_mut().filter(|p| p.deadline <= at) { p.fetching = false; }
                    watcher.changed = true;
                }
                if watcher.changed {
                    watcher.replan(&service, &send, at);
                    watcher.changed = false;
                }
            }
        }
    }
    deliveries.abort();
}

impl Watcher {
    fn reload(&mut self, service: &Service) {
        let Ok(devices) = service.store.devices() else {
            return;
        };
        let mut old = std::mem::take(&mut self.accounts);
        for device in devices {
            let account = self
                .accounts
                .entry(device.account.clone())
                .or_insert_with(|| {
                    let mut account = old.remove(&device.account).unwrap_or_default();
                    account.devices.clear();
                    account
                });
            account.devices.push(device);
        }
        self.buckets
            .retain(|(account, _), _| self.accounts.contains_key(account));
        self.changed = true;
    }

    fn receive(&mut self, service: &Service, frame: Delivery) {
        let mut event = frame.event;
        let at = now();
        if event.created_at > at + 60 {
            return;
        }
        match frame.lane {
            Lane::Account if event.kind == 10000 => {
                if let Some(a) = self.accounts.get_mut(&event.pubkey)
                    && newer(&event, a.mute.as_ref())
                {
                    // A burst admitted against a replaced mute policy has no current proof.
                    let key = event.pubkey.clone();
                    event.content.clear();
                    event.tags.retain(|t| t.len() >= 2 && t[1].len() <= 256);
                    for tag in &mut event.tags {
                        tag.truncate(2);
                        tag.shrink_to_fit();
                    }
                    a.mute = Some(event);
                    self.buckets.retain(|(account, _), _| account != &key);
                }
            }
            Lane::Account => {
                if let Some(account) = self.accounts.get_mut(&event.pubkey) {
                    self.changed |= account.relay_list(event, service.config.fixture);
                }
            }
            Lane::Profile => self.profile(event),
            Lane::Live => self.admit(service, event, frame.relay, at),
        }
    }

    fn profile(&mut self, mut event: NostrEvent) {
        let Some(profile) = self.profiles.get_mut(&event.pubkey) else {
            return;
        };
        if !newer(&event, profile.name.as_ref().map(|(old, _)| old)) {
            return;
        }
        let display = serde_json::from_str::<serde_json::Value>(&event.content)
            .ok()
            .and_then(|data| {
                ["display_name", "displayName", "name"]
                    .into_iter()
                    .find_map(|key| {
                        let name = policy::clean(data.get(key)?.as_str()?, 64);
                        (!name.is_empty()).then_some(name)
                    })
            })
            .unwrap_or_default();
        event.tags.clear();
        event.content.clear();
        profile.name = Some((event, display));
    }

    fn lookup(&mut self, actor: &str, relay: &str, at: u64) {
        if self
            .profiles
            .get(actor)
            .is_some_and(|p| p.deadline + 900 > at)
        {
            return;
        }
        if self.profiles.len() >= MAX_PROFILES
            && let Some(key) = self
                .profiles
                .iter()
                .min_by_key(|(_, p)| p.deadline)
                .map(|(k, _)| k.clone())
        {
            self.profiles.remove(&key);
        }
        self.profiles.insert(
            actor.into(),
            Profile {
                relay: relay.into(),
                deadline: at + 8,
                fetching: true,
                name: None,
            },
        );
        self.changed = true;
    }
}

fn newer(event: &NostrEvent, old: Option<&NostrEvent>) -> bool {
    old.is_none_or(|old| compare_events_desc(event, old).is_lt())
}

#[cfg(test)]
#[path = "watcher_test.rs"]
mod tests;
