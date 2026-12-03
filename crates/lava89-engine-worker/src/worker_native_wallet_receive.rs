//! Explicit NIP-61 redemption and recovery. No automatic redemption of new events.
use super::*;
use lava89_core::engine::native_wallet as wallet;
use lava89_protocol::NostrEvent;
use std::collections::BTreeSet;

pub(super) struct Request {
    pub id: String,
    pub event: String,
    pub retry: bool,
}
pub(super) fn enqueue(h: &mut Host, client: u64, account: &str, req: &str, raw: &Value) {
    let retry = raw["type"] == "retry";
    let event = raw[if retry { "operation" } else { "event" }]
        .as_str()
        .unwrap_or("");
    if !lava89_protocol::is_event_id(event) || h.native_wallet.job.is_some() {
        return;
    }
    h.native_wallet.cancel();
    h.native_wallet.redeem_request = Some(Request {
        id: req.into(),
        event: event.into(),
        retry,
    });
    start(h, client, account);
}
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
    // Never advance a since cursor past an event not yet seen.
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
fn operation(
    id: &str,
    phase: &str,
    error: Option<&str>,
    pending: Option<&journal::Journal>,
) -> Value {
    let mut op = json!({"id":id,"type":"redeem","phase":phase,"retryable":pending.is_some()});
    if let Some(error) = error {
        op["error"] = json!(error);
    }
    if let Some(j) = pending {
        op["journal"] = json!({"operation":j.event,"event":j.event,"mint":j.mint,"amount":j.amount(),
            "phase": if j.publication.is_some() {"publishing"} else if j.proofs.is_some() {"stored"} else {"prepared"}});
    }
    op
}
fn redeemed(loaded: &read::Loaded) -> BTreeSet<String> {
    loaded
        .ledger
        .activity
        .iter()
        .flat_map(|a| a.redeemed.iter().cloned())
        .collect()
}
fn incoming(
    account: &str,
    loaded: &read::Loaded,
    events: &BTreeMap<String, NostrEvent>,
    pending: Option<&journal::Journal>,
) -> Vec<Value> {
    let redeemed = redeemed(loaded);
    let mut rows = Vec::new();
    for event in events.values() {
        let Some(n) = wallet::nutzap(event, account, &loaded.info) else {
            continue;
        };
        let phase = if redeemed.contains(&n.id) {
            "redeemed"
        } else if pending.is_some_and(|j| j.event == n.id) {
            "pending"
        } else {
            "unverified"
        };
        rows.push(json!({"event":n.id,"sender":n.sender,"at":n.at,"mint":n.mint,"unit":"sat","amount":n.amount,"phase":phase}));
    }
    rows.sort_by(|a, b| {
        b["at"]
            .as_u64()
            .cmp(&a["at"].as_u64())
            .then_with(|| a["event"].as_str().cmp(&b["event"].as_str()))
    });
    rows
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
    let mut loaded = read::load(host, job).await?;
    let events = discover(job, &mut loaded).await;
    check(&host.borrow(), job)?;
    if !loaded.has_wallet || !loaded.ledger.configured {
        return read::project(host, job, loaded).await;
    }
    let (mut slot, mut pending) = journal::open(host, job).await?;
    let id = request
        .as_ref()
        .map(|r| r.id.clone())
        .or_else(|| pending.as_ref().map(|j| j.event.clone()));
    let mut error = None;
    if let Some(req) = &request {
        if let Some(j) = &pending {
            if req.event != j.event {
                error = Some("conflict");
            }
        } else if req.retry || redeemed(&loaded).contains(&req.event) {
            error = Some("conflict");
        } else {
            let prepared = async {
                if loaded.ledger.partial || loaded.info.phase != "ready" {
                    return Err("conflict");
                }
                let event = events.get(&req.event).ok_or("invalid-event")?;
                let incoming =
                    wallet::nutzap(event, &job.account, &loaded.info).ok_or("invalid-event")?;
                let key = loaded.key.as_ref().ok_or("conflict")?;
                let j = swap::prepare(job, incoming, key, writes(host, job, &loaded)?).await?;
                journal::save(host, job, &mut slot, Some(&j)).await?;
                Ok::<_, &'static str>(j)
            }
            .await;
            match prepared {
                Ok(j) => pending = Some(j),
                Err(e) => error = Some(e),
            }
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
                        add_proofs(&mut fresh, j)?;
                        loaded = fresh;
                        pending = None;
                    }
                    Err(e) => error = Some(e),
                }
            }
            Err(e) => error = Some(e),
        }
    }
    if let Some(j) = &pending {
        add_proofs(&mut loaded, j)?;
    }
    let rows = incoming(&job.account, &loaded, &events, pending.as_ref());
    let mut result = read::project(host, job, loaded).await?;
    result["incoming"] = json!(rows);
    if let Some(id) = id {
        result["operations"] = json!([operation(
            &id,
            if error.is_some() && pending.is_some() {
                "interrupted"
            } else if error.is_some() {
                "failed"
            } else {
                "complete"
            },
            error,
            pending.as_ref()
        )]);
    }
    Ok(result)
}
fn add_proofs(loaded: &mut read::Loaded, j: &journal::Journal) -> Result<(), &'static str> {
    if j.proofs.is_some() && trusted(loaded, j) {
        let id = j
            .publication
            .as_ref()
            .and_then(|p| p.first())
            .map(|p| p.id.clone())
            .unwrap_or_else(|| j.event.clone());
        loaded.ledger.token(id, &j.token()?);
    }
    Ok(())
}
