use super::*;
async fn routes(host: &Rc<RefCell<Host>>, job: &Job) -> Result<Vec<String>, &'static str> {
    // Startup NIP-65 discovery is already in flight. No additional discovery REQ.
    for turn in 0..=16 {
        {
            let h = host.borrow();
            check(&h, job)?;
            let routes = h.engine.sync_write_relays(&job.account);
            if !routes.is_empty() {
                return Ok(routes);
            }
        }
        if turn < 16 {
            crate::browser::promise::pause_for(500, Some(&job.signal))
                .await
                .map_err(|_| "cancelled")?;
        }
    }
    Err("no-write-relay")
}
fn oversized(h: &mut Host, account: &str, tag: &str) {
    if h.record_sync.ledger.first_oversized(account, tag) {
        // No content, key, relay URL or other user data in diagnostics.
        if let Ok(console) = js_sys::Reflect::get(&js_sys::global(), &"console".into())
            && let Ok(warn) = js_sys::Reflect::get(&console, &"warn".into())
            && let Some(warn) = warn.dyn_ref::<js_sys::Function>()
        {
            let _ = warn.call1(&console, &"lava89 sync record exceeds size cap".into());
        }
    }
}
pub(super) async fn execute(
    host: &Rc<RefCell<Host>>,
    job: &Job,
) -> Result<(&'static str, Vec<Record>), &'static str> {
    let routes = routes(host, job).await?;
    match &job.operation {
        Request::Read { tags, known } => {
            let answers = futures_util::future::join_all(routes.iter().map(|url| {
                network::exchange(
                    url,
                    Exchange::Read {
                        account: job.account.clone(),
                        tags: tags.clone(),
                    },
                    &job.signal,
                )
            }))
            .await;
            check(&host.borrow(), job)?;
            let events = host.borrow_mut().record_sync.ledger.read_records(
                &job.account,
                answers
                    .into_iter()
                    .flatten()
                    .map(|reply| (reply.complete, reply.events)),
            )?;
            let mut records = Vec::new();
            for (tag, event) in events {
                let revision = sync::Revision::from(&event);
                if known.get(&tag) == Some(&event.id)
                    || !host
                        .borrow_mut()
                        .record_sync
                        .ledger
                        .current(&job.account, &tag, &revision)
                {
                    continue;
                }
                let plaintext =
                    match signer::crypt(host, job, "nip44.decrypt", &event.content).await {
                        Ok(value) => value,
                        Err(code)
                            if matches!(
                                code,
                                "signer-refused"
                                    | "signer-timeout"
                                    | "signer-missing"
                                    | "unsupported"
                                    | "cancelled"
                            ) =>
                        {
                            return Err(code);
                        }
                        Err(_) => continue,
                    };
                if plaintext.len() > sync::CAP {
                    continue;
                }
                check(&host.borrow(), job)?;
                let Ok(content) = serde_json::from_str::<serde_json::Value>(&plaintext) else {
                    continue;
                };
                host.borrow_mut().record_sync.ledger.observe(
                    &job.account,
                    &tag,
                    revision.clone(),
                    Some(sync::hash(&sync::canonical(&content))),
                );
                if host
                    .borrow_mut()
                    .record_sync
                    .ledger
                    .current(&job.account, &tag, &revision)
                {
                    records.push(Record::new(tag, revision, content));
                }
            }
            Ok(("ok", records))
        }
        Request::Write {
            tag,
            content,
            after,
            intent_at,
        } => write(host, job, tag, content, after.as_ref(), *intent_at, routes).await,
    }
}
async fn write(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    tag: &str,
    content: &serde_json::Value,
    after: Option<&sync::Revision>,
    intent_at: Option<u64>,
    routes: Vec<String>,
) -> Result<(&'static str, Vec<Record>), &'static str> {
    let canonical = sync::canonical(content);
    let digest = sync::hash(&canonical);
    let at = {
        let mut h = host.borrow_mut();
        check(&h, job)?;
        if canonical.len() > sync::CAP {
            oversized(&mut h, &job.account, tag);
            return Err("too-large");
        }
        let now = h.time();
        let ledger = &mut h.record_sync.ledger;
        if let Some(after) = after {
            ledger.observe(&job.account, tag, after.clone(), None);
        }
        if let Some(revision) = ledger.admit(&job.account, tag, digest, now)? {
            return Ok((
                "unchanged",
                vec![Record::new(tag.into(), revision, content.clone())],
            ));
        }
        ledger.ordered_timestamp(&job.account, tag, intent_at, after, now / 1000)
    };
    let result = async {
        let encrypted = signer::crypt(host, job, "nip44.encrypt", &canonical).await?;
        if encrypted.len() > sync::CAP {
            oversized(&mut host.borrow_mut(), &job.account, tag);
            return Err("too-large");
        }
        signer::sign(host, job, sync::unsigned(&job.account, tag, at, encrypted)).await
    }
    .await;
    let event = match result {
        Ok(event) => event,
        Err(code) => {
            let mut h = host.borrow_mut();
            let now = h.time();
            h.record_sync.ledger.finished(&job.account, tag, now);
            return Err(code);
        }
    };
    let revision = sync::Revision::from(&event);
    {
        let mut h = host.borrow_mut();
        check(&h, job)?;
        h.record_sync
            .ledger
            .observe(&job.account, tag, revision.clone(), None);
        if !h.record_sync.ledger.current(&job.account, tag, &revision) {
            return Err("rate-limited");
        }
    }
    if intent_at.is_some() {
        let checkpoint = js_sys::Promise::new(&mut |resolve, _| {
            let mut h = host.borrow_mut();
            h.record_sync
                .checkpoints
                .insert(job.key.clone(), (revision.id.clone(), resolve));
            h.scope.direct(
                job.key.0,
                &O::SyncProposed(sync::Proposal {
                    req: job.key.1.clone(),
                    at: revision.at,
                    id: revision.id.clone(),
                }),
            );
        });
        let reply = crate::browser::promise::bounded_ms_for(
            checkpoint,
            5_000,
            "offline",
            || {},
            Some(&job.signal),
        )
        .await;
        let mut h = host.borrow_mut();
        h.record_sync.checkpoints.remove(&job.key);
        check(&h, job)?;
        if reply.ok().and_then(|v| v.as_bool()) != Some(true)
            || !h.record_sync.ledger.current(&job.account, tag, &revision)
        {
            return Err("cancelled");
        }
    }
    // At most three named own writers. A timeout can follow acceptance.
    let replies = futures_util::future::join_all(
        routes
            .iter()
            .map(|url| network::exchange(url, Exchange::Write(event.clone()), &job.signal)),
    )
    .await;
    let accepted = replies.iter().any(Result::is_ok);
    let mut h = host.borrow_mut();
    // Set the floor after all attempts: even delayed connections cannot cause a burst.
    let now = h.time();
    h.record_sync.ledger.finished(&job.account, tag, now);
    if accepted {
        h.record_sync
            .ledger
            .observe(&job.account, tag, revision.clone(), Some(digest));
    }
    check(&h, job)?;
    if !accepted || !h.record_sync.ledger.current(&job.account, tag, &revision) {
        return Err("offline");
    }
    Ok((
        "ok",
        vec![Record::new(tag.into(), revision, content.clone())],
    ))
}
