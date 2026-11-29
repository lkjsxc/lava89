use super::*;

impl Watcher {
    pub(super) fn admit(&mut self, service: &Service, event: NostrEvent, relay: String, at: u64) {
        let actor = policy::zap_actor(&event).unwrap_or_else(|| event.pubkey.clone());
        let targets: BTreeSet<_> = policy::tag_values(&event, "p").collect();
        let mut notice = None;
        let mut useful = false;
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
                        end: at + WAIT,
                        devices: BTreeMap::new(),
                    });
                let batch = bucket.devices.entry(device.id).or_insert_with(|| Batch {
                    first: notice
                        .get_or_insert_with(|| Arc::new(Notice::new(&event, &relay, actor.clone())))
                        .clone(),
                    count: 0,
                });
                batch.count = batch.count.saturating_add(1);
                useful = true;
            }
        }
        if useful && event.kind != policy::MESSAGE {
            self.lookup(&actor, &relay, at);
        }
    }

    pub(super) fn flush(&mut self, service: &Service, at: u64, out: &mpsc::Sender<Outbound>) {
        let due: Vec<_> = self
            .buckets
            .iter()
            .filter(|(_, bucket)| bucket.end <= at)
            .map(|(key, _)| key.clone())
            .collect();
        for key in due {
            let Some(bucket) = self.buckets.remove(&key) else {
                continue;
            };
            for (id, batch) in bucket.devices {
                let Ok(Some((device, lang))) = service.store.get(id) else {
                    continue;
                };
                if !policy::kind_bit(key.1).is_some_and(|bit| device.kinds & bit != 0) {
                    continue;
                }
                let name = self
                    .profiles
                    .get(&batch.first.actor)
                    .and_then(|p| p.name.as_ref())
                    .map(|(_, name)| name.as_str())
                    .filter(|name| !name.is_empty());
                let payload = batch
                    .first
                    .payload(name, lang, batch.count.saturating_sub(1));
                let _ = out.try_send((id, key.1, payload));
            }
        }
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
