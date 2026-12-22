//! Two decryption jobs at a time, released with account/view lifetime.
use super::*;
use lava89_core::engine::upload::Deadline;
impl State {
    pub(super) fn reading(&mut self) -> (&mut dm::Inbox, impl Iterator<Item = &dm::Query>) {
        let readers = self
            .views
            .iter()
            .filter(|((client, _), v)| v.visible && !self.hidden.contains(client))
            .map(|(_, v)| &v.query);
        (&mut self.inbox, readers)
    }
}
pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let mut jobs = Vec::new();
    {
        let mut h = host.borrow_mut();
        let active = if h.dm.marks_ready {
            h.dm.active(false)
        } else {
            BTreeSet::new()
        };
        let archive = h.dm.active(true);
        if active.is_empty() && archive.is_empty() {
            return;
        }
        let revision = h.engine.store.revision();
        if h.dm.queue.is_empty() && h.dm.last_scan != revision {
            let events = h.engine.store.feed(&lava89_core::store::Query {
                kinds: if archive.is_empty() {
                    vec![1059]
                } else {
                    vec![1059, 4]
                },
                limit: 16000,
                ..Default::default()
            });
            let Host { engine, dm, .. } = &mut *h;
            dm.attempted.retain(|(a, id, old)| {
                (if *old { &archive } else { &active }).contains(a)
                    && engine.store.get(id).is_some()
            });
            for event in events {
                let old = event.kind == 4;
                for account in if old { &archive } else { &active } {
                    if old
                        && dm
                            .archive
                            .cutoffs
                            .get(account)
                            .is_none_or(|cutoff| event.created_at > *cutoff)
                    {
                        continue;
                    }
                    let recipient = event
                        .tags
                        .iter()
                        .any(|t| t.first().is_some_and(|s| s == "p") && t.get(1) == Some(account));
                    if !(recipient || (old && event.pubkey == *account)) {
                        continue;
                    }
                    let key = (account.clone(), event.id.clone(), old);
                    if !dm.attempted.contains(&key) && dm.attempted.len() < 20000 {
                        dm.attempted.insert(key.clone());
                        dm.queue.push_back(key);
                    }
                    if dm.queue.len() >= 256 {
                        break;
                    }
                }
                if dm.queue.len() >= 256 {
                    break;
                }
            }
            dm.last_scan = if dm.queue.len() >= 256 {
                u64::MAX
            } else {
                revision
            };
        }
        let now = h.time();
        let background_extension: BTreeSet<_> = h
            .accounts
            .entries
            .iter()
            .filter(|a| a.signer == "extension" && h.dm.passive_read(&a.pubkey))
            .map(|a| a.pubkey.clone())
            .collect();
        while h.dm.signers.gate.reads().len() < 2 {
            let Some(index) = h.dm.queue.iter().position(|(a, _, old)| {
                !h.dm.signers.gate.reading(a)
                    && (*old
                        || !background_extension.contains(a)
                        || h.dm.background_read_at.get(a).is_none_or(|at| now >= *at))
            }) else {
                break;
            };
            let Some((account, event, old)) = h.dm.queue.remove(index) else {
                break;
            };
            let Some(client) = h.dm.client(&account, old) else {
                h.dm.attempted.remove(&(account, event, old));
                continue;
            };
            let Some(event) = h.engine.store.get(&event) else {
                continue;
            };
            let Ok(epoch) = lifetime::lease(&h, client, &account) else {
                continue;
            };
            let Ok(read) =
                h.dm.signers
                    .gate
                    .begin_view_read(&account, client, epoch, &event.id, old)
            else {
                h.dm.attempted.remove(&(account, event.id.clone(), old));
                h.dm.last_scan = u64::MAX;
                continue;
            };
            if !old && background_extension.contains(&account) {
                h.dm.background_read_at
                    .insert(account, now.saturating_add(1000));
            }
            jobs.push((read, event));
        }
    }
    for (read, event) in jobs {
        let host = host.clone();
        wasm_bindgen_futures::spawn_local(async move {
            let outcome = decrypt(&host, &read, &event).await;
            let mut h = host.borrow_mut();
            if signers::check_read(&h, &read).is_err() {
                if let Ok(Decoded::Legacy(text)) = outcome {
                    drop(lava89_core::engine::accounts::secret::SecretText::new(text));
                }
                return; // Revocation already released this identity; never touch a replacement.
            }
            h.dm.signers.gate.finish_read(&read);
            let account = read.account();
            match outcome {
                Ok(Decoded::Modern(rumor)) => {
                    let own = rumor.data.pubkey == account;
                    let (inbox, readers) = h.dm.reading();
                    let inserted = inbox.insert_reading(account, rumor, readers);
                    let now = h.time();
                    if h.engine.take_live_dm(&event.id, now) && inserted == Ok(true) && !own {
                        h.scope.direct(
                            read.client(),
                            &lava89_core::engine::wire::Output::LiveArrival(
                                serde_json::json!({"id": "", "note": false, "accounts": [account]}),
                            ),
                        );
                    }
                    if inserted.is_err() {
                        let count = h.dm.failures.entry(account.into()).or_default();
                        *count = count.saturating_add(1);
                    }
                }
                Ok(Decoded::Legacy(text)) => {
                    let (inbox, readers) = h.dm.reading();
                    let inserted = dm::routing::nips_event(&event)
                        .and_then(|e| inbox.insert_legacy_reading(account, &e, text, readers));
                    if inserted.is_err() {
                        let count = h.dm.archive.failures.entry(account.into()).or_default();
                        *count = count.saturating_add(1);
                    }
                }
                Err("rate-limited" | "too-large" | "offline") => {
                    h.dm.attempted
                        .remove(&(account.into(), event.id.clone(), read.archive()));
                    h.dm.last_scan = u64::MAX;
                }
                Err(code) if read.archive() => archive::failed(&mut h, &read, code),
                Err(_) => {
                    let count = h.dm.failures.entry(account.into()).or_default();
                    *count = count.saturating_add(1);
                }
            }
            h.dm.next_emit = 0;
            h.wake();
        });
    }
}
enum Decoded {
    Modern(lava89_nips::event::Rumor),
    Legacy(String),
}
async fn decrypt(
    host: &Rc<RefCell<Host>>,
    read: &dm::signers::Read,
    event: &lava89_protocol::NostrEvent,
) -> Result<Decoded, &'static str> {
    use lava89_core::engine::accounts::secret::SecretText;
    let event = dm::routing::nips_event(event)?;
    let deadline = Deadline::new(uploads::clock());
    let account = read.account();
    if read.archive() {
        let peer = lava89_nips::nip04::peer(&event, account).map_err(|_| "rejected")?;
        return crypto::read(
            host,
            read,
            &peer,
            "nip04.decrypt",
            event.data.content,
            deadline,
        )
        .await
        .map(Decoded::Legacy);
    }
    lava89_nips::gift_external::outer(&event, account).map_err(|_| "rejected")?;
    let text = SecretText::new(
        crypto::read(
            host,
            read,
            &event.data.pubkey,
            "nip44.decrypt",
            event.data.content,
            deadline,
        )
        .await?,
    );
    signers::check_read(&host.borrow(), read)?;
    let seal = lava89_nips::gift_external::seal(&text).map_err(|_| "rejected")?;
    let text = SecretText::new(
        crypto::read(
            host,
            read,
            &seal.data.pubkey,
            "nip44.decrypt",
            seal.data.content.clone(),
            deadline,
        )
        .await?,
    );
    signers::check_read(&host.borrow(), read)?;
    lava89_nips::gift_external::rumor(&seal, &text, account)
        .map(Decoded::Modern)
        .map_err(|_| "rejected")
}
