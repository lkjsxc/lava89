use super::*;
use lava89_core::engine::{accounts::secret::SecretText, native_wallet as wallet};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

fn newest(events: &BTreeMap<String, NostrEvent>, kind: u64) -> Option<&NostrEvent> {
    events.values().filter(|e| e.kind == kind).max_by(|a, b| {
        a.created_at
            .cmp(&b.created_at)
            .then_with(|| b.id.cmp(&a.id))
    })
}
async fn collect(
    job: &Job,
    urls: Vec<String>,
    discovery: bool,
) -> (BTreeMap<String, NostrEvent>, bool) {
    let mut events = BTreeMap::new();
    let mut complete = !urls.is_empty();
    for url in urls.into_iter().take(3) {
        if job.signal.aborted() {
            return (events, false);
        }
        let (found, ok) = network::read(&url, &job.account, discovery, &job.signal).await;
        complete &= ok;
        for (id, event) in found {
            if events.len() >= wallet::MAX_EVENTS && !events.contains_key(&id) {
                complete = false;
                break;
            }
            events.insert(id, event);
        }
    }
    (events, complete)
}
pub(super) async fn decrypt(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    ciphertext: &str,
) -> Result<SecretText, &'static str> {
    check(&host.borrow(), job)?;
    let remote = {
        let h = host.borrow();
        if let Some(value) = h.accounts.crypt(
            &job.account,
            &job.account,
            "nip44.decrypt",
            ciphertext,
            &crate::browser::random_bytes()?,
        )? {
            return Ok(SecretText::new(value));
        }
        h.accounts.remote(&job.account).ok_or("unsupported")?
    };
    let value = bunker::call(
        host,
        &remote,
        bunker::Call {
            client: job.client,
            account: Some(&job.account),
            captured: None,
            action_req: None,
            method: "nip44_decrypt",
            ms: 30_000,
            private: true,
            signal: Some(&job.signal),
        },
        vec![job.account.clone(), ciphertext.into()],
    )
    .await?;
    let value = SecretText::new(value);
    check(&host.borrow(), job)?;
    Ok(value)
}
pub(super) struct Loaded {
    pub ledger: wallet::Ledger,
    pub info: wallet::Info,
    pub has_wallet: bool,
    pub key: Option<lava89_nips::keys::SecretKey>,
    pub started: u64,
}
pub(super) async fn load(host: &Rc<RefCell<Host>>, job: &Job) -> Result<Loaded, &'static str> {
    let routes = {
        let h = host.borrow();
        check(&h, job)?;
        let mut routes = h.engine.sync_write_relays(&job.account);
        if let Some((_, entries)) = h.engine.account_relays(&job.account) {
            for r in entries {
                if (r.read || r.write) && !routes.contains(&r.url) {
                    routes.push(r.url);
                }
            }
        }
        if routes.is_empty() {
            routes = h
                .bootstrap_relays
                .iter()
                .filter(|r| r.read || r.write)
                .map(|r| r.url.clone())
                .collect();
        }
        routes
    };
    let route_truncated = routes.len() > 3;
    let (discovery, complete) = collect(job, routes.clone(), true).await;
    check(&host.borrow(), job)?;
    let info = newest(&discovery, 10019)
        .map(|e| wallet::info(&e.tags))
        .unwrap_or(wallet::Info {
            phase: "missing",
            ..Default::default()
        });
    let routes = if info.relays.is_empty() {
        routes
    } else {
        info.relays.clone()
    };
    let truncated = routes.len() > 3;
    let (events, loaded) = collect(job, routes, false).await;
    check(&host.borrow(), job)?;
    let mut ledger = wallet::Ledger::default();
    ledger.partial = route_truncated || truncated || !complete || !loaded;
    let has_wallet = newest(&events, 17375).is_some();
    if !has_wallet && (info.phase != "missing" || events.values().any(|e| e.kind == 7375)) {
        ledger.partial = true;
    }
    let started = crate::measure::epoch_now();
    let key = if let Some(event) = newest(&events, 17375) {
        let text = decrypt(host, job, &event.content).await?;
        ledger.wallet(&text, &job.account);
        wallet::receiving_key(&text, &info)
    } else {
        None
    };
    for event in events.values() {
        if crate::measure::epoch_now().saturating_sub(started) > 60_000 {
            ledger.partial = true;
            break;
        }
        check(&host.borrow(), job)?;
        match event.kind {
            5 => ledger.delete(&event.tags),
            7375 | 7376 => {
                let text = decrypt(host, job, &event.content).await?;
                if event.kind == 7375 {
                    ledger.token(event.id.clone(), &text);
                } else {
                    ledger.history(event.id.clone(), event.created_at, &text, &event.tags);
                }
            }
            _ => {}
        }
    }
    let info = ledger.info(info);
    if has_wallet && info.phase != "ready" {
        ledger.partial = true;
    }
    Ok(Loaded {
        ledger,
        info,
        has_wallet,
        key,
        started,
    })
}
pub(super) async fn project(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    loaded: Loaded,
) -> Result<Value, &'static str> {
    let Loaded {
        mut ledger,
        info,
        has_wallet,
        started,
        ..
    } = loaded;
    let mut mints = Vec::new();
    let groups = ledger.groups();
    for ((url, unit), proofs) in groups {
        check(&host.borrow(), job)?;
        // Fixed request cap; leave any excess explicitly unverified.
        if mints.len() >= wallet::MAX_MINTS {
            ledger.partial = true;
            break;
        }
        let mut result = wallet::Mint {
            url: url.clone(),
            unit: unit.clone(),
            verification: "verified",
            ..Default::default()
        };
        let keys: Vec<_> = proofs.keys().cloned().collect();
        for (i, chunk) in keys.chunks(128).enumerate() {
            check(&host.borrow(), job)?;
            let response = if i < 4 && crate::measure::epoch_now().saturating_sub(started) < 60_000
            {
                mint::check_mint(job, &url, chunk.iter().collect()).await
            } else {
                None
            };
            let values = chunk.iter().map(|y| (y.clone(), proofs[y])).collect();
            let m = wallet::balance(url.clone(), unit.clone(), values, response.as_ref());
            result.available += m.available;
            result.pending += m.pending;
            result.unverified += m.unverified;
            result.spent += m.spent;
            if m.error.is_some() {
                result.verification = m.verification;
                result.error = m.error;
                ledger.partial = true;
            }
        }
        mints.push(result);
    }
    check(&host.borrow(), job)?;
    ledger
        .activity
        .sort_by(|a, b| b.at.cmp(&a.at).then_with(|| a.id.cmp(&b.id)));
    let phase = if ledger.invalid {
        "failed"
    } else if ledger.partial {
        "partial"
    } else if !has_wallet {
        "needs-setup"
    } else {
        "ready"
    };
    let mut writes = host.borrow().engine.sync_write_relays(&job.account);
    writes.sort();
    Ok(
        json!({"account":job.account,"phase":phase,"setupRelays":writes,
        "setup":if ledger.invalid {"invalid"} else if ledger.configured {"configured"} else if ledger.partial {"unknown"} else {"missing"},
        "discovery":if ledger.partial {"partial"} else {"complete"},
        "mints":mints,"activity":ledger.activity,"nutzapInfo":info,"operations":[]}),
    )
}

pub(super) async fn execute(host: &Rc<RefCell<Host>>, job: &Job) -> Result<Value, &'static str> {
    project(host, job, load(host, job).await?).await
}
