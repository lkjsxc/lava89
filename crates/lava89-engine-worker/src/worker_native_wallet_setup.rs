//! New-wallet setup; never rotate an existing or partially published wallet.
use super::setup_progress::{preflight, report};
use super::*;
use lava89_core::engine::{native_wallet as wallet, settings::strict_relay};
use lava89_protocol::NostrEvent;
use serde::Deserialize;
#[derive(Clone, Deserialize)]
pub(super) struct Command {
    mints: Vec<String>,
    relays: Vec<String>,
    confirm: Option<String>,
}
#[derive(Clone)]
pub(super) struct Approval {
    pub(super) client: u64,
    token: String,
    expires: u64,
    mints: Vec<wallet::MintPreview>,
    relays: Vec<String>,
}
pub(super) struct Request {
    pub(super) id: String,
    command: Command,
    approval: Option<Approval>,
    pub(super) base: Value,
}
pub(super) fn enqueue(h: &mut Host, client: u64, account: &str, id: &str, raw: &Value) {
    let Some(base) = h.native_wallet.state.clone() else {
        return;
    };
    let command = serde_json::from_value::<Command>(raw.clone());
    if h.native_wallet.job.is_some() || base["setup"] != "missing" || command.is_err() {
        let mut state = base;
        state["operations"] = operation(id, "failed", Some("conflict"));
        broadcast(h, &state);
        return;
    }
    let Ok(command) = command else { return };
    let approval = h.native_wallet.approval.take();
    h.native_wallet.cancel();
    h.native_wallet.setup_request = Some(Request {
        id: id.into(),
        command,
        approval,
        base,
    });
    start(h, client, account);
}
fn operation(id: &str, phase: &str, error: Option<&str>) -> Value {
    let mut op = json!({"id":id,"type":"setup","phase":phase,"retryable":false});
    if let Some(error) = error {
        op["error"] = json!(error);
    }
    json!([op])
}
fn routes(h: &Host, job: &Job, cmd: &Command) -> Result<(Vec<String>, Vec<String>), &'static str> {
    check(h, job)?;
    let mut writes = h.engine.sync_write_relays(&job.account);
    writes.sort();
    let Some((_, entries)) = h.engine.account_relays(&job.account) else {
        return Err("conflict");
    };
    let mut reads = writes.clone();
    for r in entries {
        if (r.read || r.write) && !reads.contains(&r.url) {
            reads.push(r.url);
        }
    }
    if !(2..=3).contains(&writes.len()) || reads.len() > 3 || cmd.relays.len() > 3 {
        return Err("limit");
    }
    let mut selected = cmd
        .relays
        .iter()
        .map(|s| strict_relay(s).ok_or("invalid-event"))
        .collect::<Result<Vec<_>, _>>()?;
    selected.sort();
    if selected != writes {
        return Err("conflict");
    }
    Ok((writes, reads))
}
async fn absent(host: &Rc<RefCell<Host>>, job: &Job, urls: &[String]) -> Result<(), &'static str> {
    for url in urls {
        for discover in [true, false] {
            check(&host.borrow(), job)?;
            let (events, complete) = network::read(url, &job.account, discover, &job.signal).await;
            if !complete || !events.is_empty() {
                return Err("conflict");
            }
        }
    }
    Ok(())
}
pub(super) async fn get(job: &Job, url: &str, suffix: &str) -> Result<Value, &'static str> {
    let endpoint = format!("{url}/v1/{suffix}");
    let response = crate::browser::http::request_for_signal(
        &endpoint,
        "application/json",
        512 * 1024,
        "GET",
        (None, None, None),
        5000,
        Some(&job.signal),
    )
    .await
    .map_err(|_| "invalid-mint")?;
    if response.status != 200 || response.final_url != endpoint {
        return Err("invalid-mint");
    }
    serde_json::from_str(&response.body).map_err(|_| "invalid-mint")
}
async fn readback(job: &Job, urls: &[String], event: &NostrEvent) -> Result<(), &'static str> {
    for url in urls {
        let (events, complete) =
            network::read(url, &job.account, event.kind == 10019, &job.signal).await;
        let same = events
            .values()
            .filter(|e| e.kind == event.kind)
            .all(|e| e.id == event.id);
        if !complete || !same || !events.contains_key(&event.id) {
            return Err("conflict");
        }
    }
    Ok(())
}
async fn publish(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    urls: &[String],
    event: &NostrEvent,
    state: &mut Value,
) -> Result<(), &'static str> {
    for url in urls {
        check(&host.borrow(), job)?;
        if !publication::publish(url, event, &job.signal).await {
            return Err("interrupted");
        }
    }
    for (i, url) in urls.iter().enumerate() {
        readback(job, std::slice::from_ref(url), event).await?;
        if event.kind == 10019 {
            state["operations"][0]["setupProgress"] = json!({"saved":i+1,"total":urls.len()});
            report(host, job, state);
        }
    }
    Ok(())
}
async fn execute(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    req: &Request,
) -> Result<(Value, Option<Approval>), &'static str> {
    let (writes, reads) = routes(&host.borrow(), job, &req.command)?;
    if let Some(token) = &req.command.confirm
        && !req.approval.as_ref().is_some_and(|a| {
            a.client == job.client && &a.token == token && a.expires > crate::measure::epoch_now()
        })
    {
        return Err("conflict");
    }
    let mut state = req.base.clone();
    state["operations"] = operation(&req.id, "checking", None);
    let mints = preflight(
        host,
        job,
        &mut state,
        &req.command.mints,
        req.command.confirm.is_some(),
    )
    .await?;
    absent(host, job, &reads).await?;
    if let Some(token) = &req.command.confirm {
        let approval = req
            .approval
            .as_ref()
            .filter(|a| {
                a.client == job.client
                    && &a.token == token
                    && a.expires > crate::measure::epoch_now()
                    && a.mints == mints
                    && a.relays == writes
            })
            .ok_or("conflict")?;
        let (record, info) =
            setup_signer::prepare_events(host, job, &mints, &approval.relays).await?;
        // Signing may be slow: recheck immediately before the first write.
        absent(host, job, &reads).await?;
        if routes(&host.borrow(), job, &req.command)? != (writes.clone(), reads) {
            return Err("conflict");
        }
        state["operations"] = operation(&req.id, "publishing", None);
        state["operations"][0]["setupProgress"] = json!({"saved":0,"total":writes.len()});
        report(host, job, &state);
        publish(host, job, &writes, &record, &mut state).await?;
        publish(host, job, &writes, &info, &mut state).await?;
        readback(job, &writes, &record).await?;
        let mut state = read::execute(host, job).await?;
        if state["phase"] != "ready"
            || state["nutzapInfo"]["phase"] != "ready"
            || state["nutzapInfo"]["pubkey"] != info.tags[0][1]
        {
            return Err("conflict");
        }
        state["operations"] = operation(&req.id, "complete", None);
        Ok((state, None))
    } else {
        let approval = Approval {
            client: job.client,
            token: lava89_nips::hex(&crate::browser::random_bytes::<16>()?),
            expires: crate::measure::epoch_now() + 120_000,
            mints,
            relays: writes,
        };
        let rows = state["operations"][0]["setupMints"].take();
        state["operations"] = operation(&req.id, "awaiting-trust", None);
        state["operations"][0]["setupMints"] = rows;
        state["operations"][0]["setupPreview"] = json!({"approval":approval.token,"expiresAt":approval.expires,
            "mints":approval.mints,"relays":approval.relays});
        Ok((state, Some(approval)))
    }
}
pub(super) async fn run(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    req: Request,
) -> (Value, Option<Approval>) {
    match execute(host, job, &req).await {
        Ok(result) => result,
        Err(error) => {
            let previous = host
                .borrow()
                .native_wallet
                .state
                .clone()
                .unwrap_or_default();
            let mut state = req.base;
            // After any confirmed attempt, or an ambiguous relay read, do not permit
            // another key generation until an explicit refresh establishes absence.
            if req.command.confirm.is_some() || error == "conflict" {
                state["phase"] = json!("partial");
                state["setup"] = json!("unknown");
                state["discovery"] = json!("partial");
            }
            state["operations"] = operation(&req.id, "failed", Some(error));
            super::setup_progress::copy_progress(&previous, &mut state, &req.id);
            (state, None)
        }
    }
}
