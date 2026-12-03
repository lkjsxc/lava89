//! Read-only note-zap eligibility. Never reserve tokens or publish on a quote.
use super::*;
use lava89_core::engine::native_wallet as wallet;

pub(super) async fn execute(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    req: &receive::Request,
    recipient: &str,
) -> Result<Value, &'static str> {
    let mut result = req.base.clone();
    let mut balance = 0u64;
    let mut maximum = 0u64;
    if result["phase"] == "ready"
        && result["discovery"] == "complete"
        && result["nutzapInfo"]["phase"] == "ready"
        && result["operations"]
            .as_array()
            .is_some_and(|ops| ops.iter().all(|op| op["journal"].is_null()))
        && lava89_protocol::is_pubkey(recipient)
        && recipient != job.account
        && let Ok(info) = send::recipient(host, job, recipient).await
        && let Ok(loaded) = read::load(host, job).await
    {
        if !loaded.ledger.partial && loaded.info.phase == "ready" {
            for m in send::common_mints(&loaded, &info) {
                if crate::measure::epoch_now().saturating_sub(loaded.started) >= 60_000 {
                    break;
                }
                check(&host.borrow(), job)?;
                let Some(url) = wallet::mint_url(&m.url) else {
                    continue;
                };
                let available = result["mints"]
                    .as_array()
                    .and_then(|rows| {
                        rows.iter().find(|row| {
                            row["url"] == url
                                && row["unit"] == "sat"
                                && row["verification"] == "verified"
                        })
                    })
                    .and_then(|row| row["available"].as_u64())
                    .unwrap_or(0);
                if available == 0 {
                    continue;
                }
                // Whole-token rollover must fit the same bound as the actual send.
                let Ok(spend) = loaded.ledger.spend_capacity(&url) else {
                    continue;
                };
                if send::checked_keys(job, &spend, 0, true).await.is_err() {
                    continue;
                }
                let ys = spend
                    .proofs
                    .iter()
                    .filter_map(|p| wallet::hash_to_curve(&p.secret))
                    .collect::<Vec<_>>();
                let states = mint::check_mint(job, &url, ys.iter().collect()).await;
                let checked = wallet::balance(
                    url,
                    "sat".into(),
                    ys.into_iter()
                        .zip(spend.proofs.iter().map(|p| p.amount))
                        .collect(),
                    states.as_ref(),
                );
                if checked.verification != "verified" || checked.available != spend.amount {
                    continue;
                }
                let usable = available.min(spend.amount);
                balance = balance.saturating_add(usable);
                maximum = maximum.max(usable);
            }
        }
    }
    check(&host.borrow(), job)?;
    result["operations"] = json!([{"id":req.id,"type":"nutzap-quote","phase":"complete","retryable":false,
        "nutzapQuote":{"recipient":recipient,"balance":balance,"maxAmount":maximum}}]);
    Ok(result)
}
