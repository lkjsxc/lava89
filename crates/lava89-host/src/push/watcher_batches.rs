use super::*;
use crate::push::store::Language;
use std::collections::btree_map::Entry;

const WINDOW: Duration = Duration::from_secs(30);
const NAME_WAIT: Duration = Duration::from_secs(2);

pub(super) struct Bucket {
    end: Instant,
    devices: BTreeMap<i64, Batch>,
}

impl Bucket {
    pub(super) fn retain_devices(&mut self, devices: &[Device]) {
        self.devices
            .retain(|id, _| devices.iter().any(|device| device.id == *id));
    }
}

struct Batch {
    lead: Option<(Arc<Notice>, Instant)>,
    followup: Option<(Arc<Notice>, u32)>,
}

impl Watcher {
    pub(super) fn admit(
        &mut self,
        service: &Service,
        event: NostrEvent,
        relay: String,
        at: u64,
        arrival: Instant,
    ) -> bool {
        let actor = policy::zap_actor(&event).unwrap_or_else(|| event.pubkey.clone());
        let targets: BTreeSet<_> = policy::tag_values(&event, "p").collect();
        let mut notice = None;
        let mut event_notice = || {
            notice
                .get_or_insert_with(|| Arc::new(Notice::new(&event, &relay, actor.clone())))
                .clone()
        };
        let mut useful = false;
        let mut new_lead = false;
        for target in targets {
            let Some(account) = self.accounts.get(target) else {
                continue;
            };
            for device in &account.devices {
                if !policy::matches(device, &event, &actor, account.mute.as_ref(), at)
                    || !service
                        .store
                        .seen_first(device.id, &event.id, at)
                        .unwrap_or_default()
                {
                    continue;
                }
                let bucket = self
                    .buckets
                    .entry((target.to_owned(), event.kind))
                    .or_insert_with(|| Bucket {
                        end: arrival + WINDOW,
                        devices: BTreeMap::new(),
                    });
                match bucket.devices.entry(device.id) {
                    Entry::Vacant(slot) => {
                        let wait = if event.kind == policy::MESSAGE {
                            Duration::ZERO
                        } else {
                            NAME_WAIT
                        };
                        slot.insert(Batch {
                            lead: Some((event_notice(), (arrival + wait).min(bucket.end))),
                            followup: None,
                        });
                        new_lead = true;
                    }
                    Entry::Occupied(mut slot) => {
                        let (_, count) = slot
                            .get_mut()
                            .followup
                            .get_or_insert_with(|| (event_notice(), 0));
                        *count = count.saturating_add(1);
                    }
                }
                useful = true;
            }
        }
        if useful && event.kind != policy::MESSAGE {
            self.lookup(&actor, &relay, at);
        }
        new_lead
    }

    pub(super) fn flush(
        &mut self,
        service: &Service,
        at: Instant,
        out: &mpsc::Sender<Outbound>,
    ) -> Option<Instant> {
        let mut next = None;
        let mut schedule = |due| next = Some(next.map_or(due, |old: Instant| old.min(due)));
        self.buckets.retain(|(_, kind), bucket| {
            let ended = bucket.end <= at;
            if !ended {
                schedule(bucket.end);
            }
            for (&id, batch) in &mut bucket.devices {
                if let Some((notice, due)) = &batch.lead {
                    let name = display_name(&self.profiles, notice);
                    if *due <= at || name.is_some() {
                        enqueue(service, out, id, *kind, |lang| {
                            notice.payload(name, lang, 0)
                        });
                        batch.lead = None;
                    } else {
                        schedule(*due);
                    }
                }
                if ended && let Some((notice, count)) = &batch.followup {
                    let name = display_name(&self.profiles, notice);
                    enqueue(service, out, id, *kind, |lang| {
                        notice.payload(name, lang, *count)
                    });
                }
            }
            !ended
        });
        next
    }
}

fn display_name<'a>(profiles: &'a BTreeMap<String, Profile>, notice: &Notice) -> Option<&'a str> {
    profiles
        .get(&notice.actor)?
        .name
        .as_ref()
        .map(|(_, name)| name.as_str())
        .filter(|name| !name.is_empty())
}

fn enqueue(
    service: &Service,
    out: &mpsc::Sender<Outbound>,
    id: i64,
    kind: u64,
    payload: impl FnOnce(Language) -> Payload,
) {
    if let Ok(Some((device, lang))) = service.store.get(id)
        && policy::kind_bit(kind).is_some_and(|bit| device.kinds & bit != 0)
    {
        let _ = out.try_send((id, kind, payload(lang)));
    }
}

pub(super) type Outbound = (i64, u64, Payload);

pub(super) async fn deliveries(service: Weak<Service>, mut rx: mpsc::Receiver<Outbound>) {
    let mut jobs = tokio::task::JoinSet::new();
    loop {
        tokio::select! {
            _ = jobs.join_next(), if !jobs.is_empty() => {}
            data = rx.recv(), if jobs.len() < 12 => {
                let Some((id, kind, payload)) = data else { break };
                let Some(service) = service.upgrade() else { break };
                jobs.spawn(async move {
                    let Ok(_permit) = service.sends.acquire().await else { return };
                    if let Ok(Some((device, _))) = service.store.get(id)
                        && policy::kind_bit(kind).is_some_and(|bit| device.kinds & bit != 0) {
                        let _ = service.deliver(&device, &payload).await;
                    }
                });
            }
        }
    }
}
