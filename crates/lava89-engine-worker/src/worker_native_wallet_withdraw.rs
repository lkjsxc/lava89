//! An authorized melt is never redispatched after an interrupted journal.
use super::*;
use crate::browser::idb_drafts::Slot;
use lava89_core::engine::native_wallet as wallet;
use lava89_protocol::NostrEvent;
#[path = "worker_native_wallet_address.rs"]
pub(super) mod address;
#[path = "worker_native_wallet_withdraw_publication.rs"]
mod publish;

async fn prepare(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    loaded: &read::Loaded,
    req: &receive::Request,
) -> Result<journal::Journal, &'static str> {
    let q: withdraw_quote::Preview =
        serde_json::from_value(req.base["operations"][0]["withdrawQuote"].clone())
            .map_err(|_| "quote-expired")?;
    let now = crate::measure::epoch_now();
    if !q.valid() || !q.affordable || req.raw["operation"] != q.operation || q.expires_at <= now {
        return Err("quote-expired");
    }
    if !loaded.info.mints.iter().any(|m| {
        wallet::mint_url(&m.url).as_deref() == Some(&q.mint) && m.units.iter().any(|u| u == "sat")
    }) {
        return Err("conflict");
    }
    let (spend, set, fee) =
        withdraw_quote::selection(job, loaded, &q.mint, q.amount, q.network_fee).await?;
    if fee != q.mint_fee {
        return Err("quote-expired");
    }
    let count = wallet::melt::melt_blank_count(spend.amount, q.amount, fee).ok_or("limit")?;
    let mut outputs = Vec::new();
    for _ in 0..count {
        outputs.push(
            wallet::OutputSecret::new(
                set.id.clone(),
                1,
                set.keys.get(&1).ok_or("invalid-mint")?.clone(),
                crate::browser::random_bytes()?,
                crate::browser::random_bytes()?,
            )
            .ok_or("internal")?,
        );
    }
    let j = journal::Journal {
        event: q.operation.clone(),
        sender: job.account.clone(),
        receiving: loaded.info.pubkey.clone().ok_or("conflict")?,
        mint: q.mint.clone(),
        inputs: spend.proofs,
        outputs,
        proofs: None,
        publication: None,
        relays: receive::writes(host, job, loaded)?,
        action: journal::Action::Withdraw {
            quote: q.clone(),
            deleted: spend.deleted,
            keys: set.keys,
            fee: None,
        },
    };
    if swap::states(job, &j).await?.iter().any(|s| s != "UNSPENT") {
        return Err("conflict");
    }
    let status = withdraw_settle::status(job, &q).await?;
    if status["state"] != "UNPAID" || q.expires_at <= crate::measure::epoch_now() {
        return Err("quote-expired");
    }
    Ok(j)
}
async fn settle(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    loaded: &read::Loaded,
    slot: &mut Slot,
    j: &mut journal::Journal,
    dispatch: bool,
) -> Result<&'static str, &'static str> {
    if !receive::trusted(loaded, j) || receive::writes(host, job, loaded)? != j.relays {
        return Err("conflict");
    }
    if j.proofs.is_none() {
        let journal::Action::Withdraw { quote, .. } = &j.action else {
            return Err("internal");
        };
        check(&host.borrow(), job)?;
        let dispatch = dispatch && quote.expires_at > crate::measure::epoch_now();
        match withdraw_settle::resolve(job, j, dispatch).await? {
            withdraw_settle::Outcome::Pending => return Ok("pending"),
            withdraw_settle::Outcome::Failed => return Ok("failed"),
            withdraw_settle::Outcome::Paid(proofs, value) => {
                let journal::Action::Withdraw { fee, .. } = &mut j.action else {
                    return Err("internal");
                };
                *fee = Some(value);
                j.proofs = Some(proofs);
                if let Err(e) = journal::save(host, job, slot, Some(j)).await {
                    j.proofs = None;
                    if let journal::Action::Withdraw { fee, .. } = &mut j.action {
                        *fee = None;
                    }
                    return Err(e);
                }
            }
        }
    }
    if j.publication.is_none() {
        j.publication = Some(publish::signed(host, job, j).await?);
        if let Err(e) = journal::save(host, job, slot, Some(j)).await {
            j.publication = None;
            return Err(e);
        }
    }
    recovery::publish_events(host, job, j).await?;
    Ok("complete")
}
fn operation(id: &str, phase: &str, error: Option<&str>, j: Option<&journal::Journal>) -> Value {
    let mut op = json!({"id":id,"type":"withdraw","phase":phase,"retryable":false});
    if let Some(e) = error {
        op["error"] = json!(e);
    }
    if let Some(j) = j
        && let journal::Action::Withdraw { quote, fee, .. } = &j.action
    {
        op["withdrawQuote"] = json!(quote);
        if let Some(f) = fee {
            op["fee"] = json!(f);
        }
        if !matches!(phase, "complete" | "failed") {
            op["retryable"] = json!(true);
            op["journal"] = json!({"operation":j.event,"event":j.event,"mint":j.mint,"amount":quote.amount,
                "phase":if j.publication.is_some() {"publishing"} else if j.proofs.is_some() {"stored"} else {"prepared"}});
        }
    }
    op
}
pub(super) async fn run(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    mut loaded: read::Loaded,
    events: BTreeMap<String, NostrEvent>,
    mut slot: Slot,
    mut pending: Option<journal::Journal>,
    req: Option<receive::Request>,
) -> Result<Value, &'static str> {
    let id = req
        .as_ref()
        .map(|r| r.id.clone())
        .or_else(|| pending.as_ref().map(|j| j.event.clone()))
        .ok_or("internal")?;
    let mut dispatch = false;
    let mut op = operation(&id, "failed", Some("conflict"), None);
    if pending.is_none()
        && let Some(req) = req.as_ref()
    {
        if req.kind() == "withdraw-address" {
            op = address::lookup(job, req).await;
        } else if req.kind() == "withdraw-address-quote" {
            op = address::quote(host, job, &loaded, req).await;
        } else if req.kind() == "withdraw-quote" {
            op = match withdraw_quote::preview(host, job, &loaded, &req.raw).await {
                Ok(q) => {
                    json!({"id":id,"type":"withdraw-quote","phase":"complete","withdrawQuote":q,"retryable":false})
                }
                Err(e) => {
                    json!({"id":id,"type":"withdraw-quote","phase":"failed","error":e,"retryable":false})
                }
            };
        } else if req.kind() == "withdraw" {
            match prepare(host, job, &loaded, req).await {
                Ok(j) => {
                    journal::save(host, job, &mut slot, Some(&j)).await?;
                    pending = Some(j);
                    dispatch = true;
                }
                Err(e) => op = operation(&id, "failed", Some(e), None),
            }
        }
    }
    if let Some(mut j) = pending {
        let mut progress = req
            .as_ref()
            .map(|r| r.base.clone())
            .unwrap_or_else(|| empty(Some(&job.account), "loading", None));
        progress["operations"] = json!([operation(&id, "swapping", None, Some(&j))]);
        setup_progress::report(host, job, &progress);
        let result = settle(host, job, &loaded, &mut slot, &mut j, dispatch).await;
        let (phase, error) = match result {
            Ok("complete" | "failed") => {
                let phase = result?;
                match journal::save(host, job, &mut slot, None).await {
                    Ok(()) => {
                        loaded = read::load(host, job).await?;
                        incoming::add_proofs(&mut loaded, &j)?;
                        (phase, (phase == "failed").then_some("payment-failed"))
                    }
                    Err(e) => ("interrupted", Some(e)),
                }
            }
            Ok("pending") => ("pending", None),
            Ok(_) => return Err("internal"),
            Err(e) => ("interrupted", Some(e)),
        };
        op = operation(&id, phase, error, Some(&j));
        if !matches!(phase, "complete" | "failed") {
            incoming::add_proofs(&mut loaded, &j)?;
            if let journal::Action::Withdraw { deleted, .. } = &j.action {
                let mut tags = vec![vec!["k".into(), "7375".into()]];
                tags.extend(deleted.iter().map(|id| vec!["e".into(), id.clone()]));
                loaded.ledger.delete(&tags);
            }
            // The only reservation is the durable slot. Do not expose its inputs.
            loaded.ledger.activity.push(wallet::Activity {
                id: j.event.clone(),
                at: crate::measure::epoch_now(),
                direction: "out".into(),
                amount: j.amount(),
                unit: "sat".into(),
                redeemed: vec![],
                method: Some("lightning".into()),
                status: Some("pending".into()),
                recipient: None,
                fee: None,
            });
        }
    }
    let mut rows = incoming::incoming(&job.account, &loaded, &events, None);
    incoming::incoming_authors(&host.borrow(), &mut rows);
    let mut result = read::project(host, job, loaded).await?;
    result["incoming"] = json!(rows);
    result["operations"] = json!([op]);
    Ok(result)
}
