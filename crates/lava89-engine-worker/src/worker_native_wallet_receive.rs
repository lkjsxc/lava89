use super::*;
use lava89_core::engine::native_wallet as wallet;
use lava89_protocol::NostrEvent;
use std::collections::BTreeSet;
#[path = "worker_native_wallet_request.rs"]
mod request;
pub(super) use request::{Request, deposit_progress, enqueue};
async fn discover(job: &Job, loaded: &mut read::Loaded) -> BTreeMap<String, NostrEvent> {
    let mut events = BTreeMap::new();
    if loaded.info.phase != "ready" || !loaded.ledger.configured {
        return events;
    }
    let mints = loaded
        .info
        .mints
        .iter()
        .filter(|m| m.units.iter().any(|u| u == "sat"))
        .map(|m| m.url.clone())
        .collect::<Vec<_>>();
    if mints.len() > wallet::MAX_MINTS || loaded.info.relays.len() > 3 {
        loaded.ledger.partial = true;
        return events;
    }
    // Repeat the bounded window, including all late deliveries within it.
    for relay in &loaded.info.relays {
        let (found, complete) = network::incoming(relay, &job.account, &mints, &job.signal).await;
        loaded.ledger.partial |= !complete;
        for (id, event) in found {
            if events.len() >= wallet::MAX_INCOMING && !events.contains_key(&id) {
                loaded.ledger.partial = true;
                break;
            }
            events.insert(id, event);
        }
    }
    events
}
pub(super) fn redeemed(loaded: &read::Loaded) -> BTreeSet<String> {
    loaded
        .ledger
        .activity
        .iter()
        .flat_map(|a| a.redeemed.iter().cloned())
        .collect()
}
pub(super) fn trusted(loaded: &read::Loaded, j: &journal::Journal) -> bool {
    loaded.ledger.configured
        && !loaded.ledger.invalid
        && loaded.info.phase == "ready"
        && loaded.info.pubkey.as_deref() == Some(&j.receiving)
        && loaded.info.mints.iter().any(|m| {
            wallet::mint_url(&m.url).as_deref() == Some(&j.mint)
                && m.units.iter().any(|u| u == "sat")
        })
}
pub(super) fn writes(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    loaded: &read::Loaded,
) -> Result<Vec<String>, &'static str> {
    let h = host.borrow();
    check(&h, job)?;
    let mut relays = h.engine.sync_write_relays(&job.account);
    relays.sort();
    relays.dedup();
    if !(2..=3).contains(&relays.len()) || relays.iter().any(|r| !loaded.info.relays.contains(r)) {
        return Err("conflict");
    }
    Ok(relays)
}
pub(super) async fn execute(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    request: Option<Request>,
) -> Result<Value, &'static str> {
    if let Some(req) = &request
        && let Some(recipient) = req.quote_recipient()
    {
        return quote::execute(host, job, req, recipient).await;
    }
    if let Some(req) = request.as_ref().filter(|r| r.address_lookup()) {
        return withdraw::address::lookup_state(host, job, req).await;
    }
    let mut loaded = read::load(host, job).await?;
    let events = discover(job, &mut loaded).await;
    check(&host.borrow(), job)?;
    if !loaded.has_wallet || !loaded.ledger.configured {
        return read::project(host, job, loaded).await;
    }
    let (mut slot, mut pending) = journal::open(host, job).await?;
    if pending.as_ref().is_some_and(|j| j.kind() == "withdraw")
        || (pending.is_none() && request.as_ref().is_some_and(Request::is_withdraw))
    {
        return withdraw::run(host, job, loaded, events, slot, pending, request).await;
    }
    let id = request
        .as_ref()
        .map(|r| r.id.clone())
        .or_else(|| pending.as_ref().map(|j| j.event.clone()));
    let mut kind = pending
        .as_ref()
        .map(|j| j.kind())
        .or_else(|| request.as_ref().map(Request::kind))
        .unwrap_or("redeem");
    if request.is_none()
        && let Some(j) = &pending
        && (j.kind() == "redeem"
            || host
                .borrow()
                .native_wallet
                .state
                .as_ref()
                .is_none_or(|s| s["phase"] == "loading"))
    {
        let mut state = empty(Some(&job.account), "loading", None);
        state["operations"] = json!([request::operation(
            &j.event,
            kind,
            "swapping",
            None,
            Some(j),
            None
        )]);
        setup_progress::report(host, job, &state);
    }
    let mut target = pending
        .as_ref()
        .and_then(request::send_target)
        .or_else(|| request.as_ref().and_then(Request::send_target));
    let mut error = None;
    let mut payment = None;
    let mut expired = None;
    if let Some(req) = &request {
        if let Some(j) = &pending {
            if !req.matches(j) {
                error = Some("conflict");
            }
        } else {
            match request::prepare(host, job, &loaded, &events, req).await {
                Ok(j) => {
                    kind = j.kind();
                    journal::save(host, job, &mut slot, Some(&j)).await?;
                    target = request::send_target(&j);
                    pending = Some(j);
                }
                Err(e) => error = Some(e),
            }
        }
        // No quote or mint request (including a balance refresh) on local refusal.
        if matches!(error, Some("no-common-mint" | "insufficient-funds"))
            && pending.is_none()
            && req.kind() == "send"
        {
            let mut result = req.base.clone();
            result["operations"] = json!([request::operation(
                &req.id, kind, "failed", error, None, None
            )]);
            if let Some(target) = target {
                result["operations"][0]["sendTarget"] = target;
            }
            return Ok(result);
        }
    }
    if error.is_none()
        && let Some(j) = pending.as_mut()
    {
        match recovery::resume(host, job, &loaded, &mut slot, j).await {
            Ok(()) => {
                // Do not clear the local durable copy until both signed records
                // have been read back at all selected relays.
                match journal::save(host, job, &mut slot, None).await {
                    Ok(()) => {
                        let mut fresh = read::load(host, job).await?;
                        // Keep the committed output in this projection even if a relay
                        // withholds it after the readback. Dedup by proof Y.
                        incoming::add_proofs(&mut fresh, j)?;
                        loaded = fresh;
                        payment = j
                            .publication
                            .as_ref()
                            .and_then(|p| p.iter().find(|e| e.kind == 9321))
                            .map(|e| e.id.clone());
                        pending = None;
                    }
                    Err(e) => error = Some(e),
                }
            }
            Err("quote-expired") => {
                // Publication readback has completed. The quote is terminal, not retryable.
                match journal::save(host, job, &mut slot, None).await {
                    Ok(()) => {
                        expired = Some(
                            request::operation(
                                &j.event,
                                kind,
                                "failed",
                                Some("quote-expired"),
                                Some(j),
                                None,
                            )["quote"]
                                .clone(),
                        );
                        pending = None;
                        loaded = read::load(host, job).await?;
                        error = Some("quote-expired");
                    }
                    Err(e) => error = Some(e),
                }
            }
            Err(e) => error = Some(e),
        }
    }
    if let Some(j) = &pending {
        incoming::add_proofs(&mut loaded, j)?;
    }
    let mut rows = incoming::incoming(&job.account, &loaded, &events, pending.as_ref());
    incoming::incoming_authors(&host.borrow(), &mut rows);
    let mut result = read::project(host, job, loaded).await?;
    result["incoming"] = json!(rows);
    if let Some(id) = id {
        let mut op = request::operation(
            &id,
            kind,
            if error == Some("awaiting-payment") {
                "awaiting-payment"
            } else if error.is_some() && pending.is_some() {
                "interrupted"
            } else if error.is_some() {
                "failed"
            } else {
                "complete"
            },
            error.filter(|e| *e != "awaiting-payment"),
            pending.as_ref(),
            payment.as_deref(),
        );
        if let Some(quote) = expired {
            op["quote"] = quote;
        }
        if let Some(event) = request.as_ref().and_then(Request::event) {
            op["event"] = json!(event);
        }
        if let Some(target) = target {
            op["sendTarget"] = target;
        }
        result["operations"] = json!([op]);
    }
    Ok(result)
}
