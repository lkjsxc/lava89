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
fn crypt(h: &Host, account: &str, operation: &str, data: &str) -> Result<String, &'static str> {
    h.accounts
        .crypt(
            account,
            account,
            operation,
            data,
            &crate::browser::random_bytes()?,
        )?
        .ok_or("unsupported")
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
) -> Result<Vec<Record>, &'static str> {
    let routes = routes(host, job).await?;
    match &job.operation {
        Request::Read { tags } => {
            let events = network::exchange(
                &routes[0],
                Exchange::Read {
                    account: job.account.clone(),
                    tags: tags.clone(),
                },
                &job.signal,
            )
            .await?;
            let mut h = host.borrow_mut();
            check(&h, job)?;
            let mut records = Vec::new();
            for (tag, event) in events {
                let Ok(plaintext) = crypt(&h, &job.account, "nip44.decrypt", &event.content) else {
                    continue;
                };
                let Ok(content) = serde_json::from_str::<serde_json::Value>(&plaintext) else {
                    continue;
                };
                h.record_sync.ledger.observed(
                    &job.account,
                    &tag,
                    sync::hash(&sync::canonical(&content)),
                );
                records.push(Record {
                    tag,
                    at: event.created_at,
                    id: event.id,
                    content,
                });
            }
            Ok(records)
        }
        Request::Write { tag, content } => write(host, job, tag, content, routes).await,
    }
}
async fn write(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    tag: &str,
    content: &serde_json::Value,
    routes: Vec<String>,
) -> Result<Vec<Record>, &'static str> {
    let canonical = sync::canonical(content);
    let digest = sync::hash(&canonical);
    let event = {
        let mut h = host.borrow_mut();
        check(&h, job)?;
        if canonical.len() > sync::CAP {
            oversized(&mut h, &job.account, tag);
            return Err("too-large");
        }
        let encrypted = crypt(&h, &job.account, "nip44.encrypt", &canonical)?;
        if encrypted.len() > sync::CAP {
            oversized(&mut h, &job.account, tag);
            return Err("too-large");
        }
        let now = h.time();
        h.record_sync.ledger.admit(&job.account, tag, digest, now)?;
        h.accounts
            .sign(&sync::unsigned(&job.account, tag, now / 1000, encrypted))?
            .ok_or("unsupported")?
    };
    let mut accepted = false;
    for route in routes {
        if check(&host.borrow(), job).is_err() {
            break;
        }
        accepted |= network::exchange(&route, Exchange::Write(event.clone()), &job.signal)
            .await
            .is_ok();
    }
    let mut h = host.borrow_mut();
    // Set the floor after all attempts: even delayed connections cannot cause a burst.
    let now = h.time();
    h.record_sync.ledger.finished(&job.account, tag, now);
    if accepted {
        h.record_sync.ledger.sent(&job.account, tag, digest);
    }
    check(&h, job)?;
    if !accepted {
        return Err("offline");
    }
    Ok(vec![Record {
        tag: tag.into(),
        at: event.created_at,
        id: event.id,
        content: content.clone(),
    }])
}
