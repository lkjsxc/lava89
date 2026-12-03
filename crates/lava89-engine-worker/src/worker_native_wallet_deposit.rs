//! NUT-04: quote and fixed blinded outputs, stored before quote or mint dispatch.
use super::*;
use lava89_core::engine::native_wallet as wallet;

pub(super) fn valid_quote_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
pub(super) fn operation_id() -> Result<String, &'static str> {
    Ok(lava89_nips::hex(&crate::browser::random_bytes::<32>()?))
}
pub(super) fn outputs(
    set: &wallet::Keyset,
    amount: u64,
    recipient: Option<&str>,
) -> Result<Vec<wallet::OutputSecret>, &'static str> {
    if amount == 0 {
        return Ok(vec![]);
    }
    wallet::denominations(amount, &set.keys)
        .ok_or("invalid-mint")?
        .into_iter()
        .map(|a| {
            let nonce = crate::browser::random_bytes()?;
            let r = crate::browser::random_bytes()?;
            let key = set.keys[&a].clone();
            if let Some(recipient) = recipient {
                wallet::OutputSecret::locked(set.id.clone(), a, key, recipient, nonce, r)
            } else {
                wallet::OutputSecret::new(set.id.clone(), a, key, nonce, r)
            }
            .ok_or("internal")
        })
        .collect()
}
pub(super) async fn prepare(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    loaded: &read::Loaded,
    raw: &Value,
) -> Result<journal::Journal, &'static str> {
    let mint =
        wallet::mint_url(raw["mint"].as_str().ok_or("invalid-mint")?).ok_or("invalid-mint")?;
    let amount = raw["amount"]
        .as_u64()
        .filter(|a| (1..=1 << 40).contains(a))
        .ok_or("limit")?;
    if !loaded.info.mints.iter().any(|m| {
        wallet::mint_url(&m.url).as_deref() == Some(&mint) && m.units.iter().any(|u| u == "sat")
    }) {
        return Err("invalid-mint");
    }
    let (sets, index) = swap::keys(job, &mint, &[]).await?;
    let outputs = outputs(&sets[index], amount, None)?;
    if outputs.len() > 16 {
        return Err("limit");
    }
    Ok(journal::Journal {
        action: journal::Action::Deposit { quote: None },
        event: operation_id()?,
        sender: job.account.clone(),
        mint,
        receiving: loaded.info.pubkey.clone().ok_or("conflict")?,
        inputs: vec![],
        outputs,
        proofs: None,
        publication: None,
        relays: receive::writes(host, job, loaded)?,
    })
}
pub(super) async fn execute(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    slot: &mut crate::browser::idb_drafts::Slot,
    j: &mut journal::Journal,
) -> Result<Vec<wallet::CashProof>, &'static str> {
    let amount = j.amount();
    let journal::Action::Deposit { quote } = &mut j.action else {
        return Err("internal");
    };
    if quote.is_none() {
        check(&host.borrow(), job)?;
        // A lost quote response cannot debit anything. Only a durably recorded invoice is exposed.
        let value = swap::post(
            job,
            &j.mint,
            "mint/quote/bolt11",
            &json!({"amount":amount,"unit":"sat"}),
        )
        .await?;
        let id = value["quote"]
            .as_str()
            .filter(|v| valid_quote_id(v))
            .ok_or("invalid-mint")?;
        let invoice = value["request"]
            .as_str()
            .filter(|v| !v.is_empty() && v.len() <= 8192)
            .ok_or("invalid-mint")?;
        let invoice_details =
            lava89_nips::invoice::Invoice::parse(invoice).map_err(|_| "invalid-mint")?;
        let expiry = value["expiry"].as_u64().ok_or("invalid-mint")?.min(
            invoice_details
                .timestamp()
                .saturating_add(invoice_details.expiry()),
        );
        if invoice_details.amount_msat() != amount.checked_mul(1000)
            || (!j.mint.starts_with("http://")
                && !invoice
                    .to_ascii_lowercase()
                    .strip_prefix("lnbc")
                    .is_some_and(|v| v.starts_with(|c: char| c.is_ascii_digit())))
            || expiry.saturating_mul(1000) <= crate::measure::epoch_now()
        {
            return Err("invalid-mint");
        }
        *quote = Some(journal::Quote {
            id: id.into(),
            invoice: invoice.into(),
            expiry,
        });
        if let Err(error) = journal::save(host, job, slot, Some(j)).await {
            // Do not offer an invoice that may not have reached durable storage.
            j.action = journal::Action::Deposit { quote: None };
            return Err(error);
        }
        return Err("awaiting-payment");
    }
    let journal::Action::Deposit { quote: Some(quote) } = &j.action else {
        return Err("internal");
    };
    let value = setup::get(job, &j.mint, &format!("mint/quote/bolt11/{}", quote.id)).await?;
    if value["quote"] != quote.id || value["request"] != quote.invoice {
        return Err("invalid-mint");
    }
    match value["state"].as_str() {
        Some("UNPAID") => {
            return Err(
                if quote.expiry.saturating_mul(1000) <= crate::measure::epoch_now() {
                    "quote-expired"
                } else {
                    "awaiting-payment"
                },
            );
        }
        Some("PAID" | "ISSUED") => {}
        _ => return Err("interrupted"),
    }
    // The quote is confirmed paid/issued; expose progress without starting another mint request.
    let state = {
        let h = host.borrow();
        h.native_wallet.state.clone()
    };
    if let Some(mut state) = state {
        let id = state["operations"][0]["id"]
            .as_str()
            .unwrap_or(&j.event)
            .to_owned();
        state["operations"] = json!([request::operation(
            &id,
            "deposit",
            "swapping",
            None,
            Some(j),
            None
        )]);
        setup_progress::report(host, job, &state);
    }
    if let Some(proofs) = swap::restore(job, j).await? {
        return Ok(proofs);
    }
    if value["state"] != "PAID" {
        return Err("interrupted");
    }
    check(&host.borrow(), job)?;
    let response = swap::post(
        job,
        &j.mint,
        "mint/bolt11",
        &json!({"quote":quote.id,"outputs":swap::outputs(j)}),
    )
    .await?;
    swap::unblind(j, response["signatures"].as_array().ok_or("interrupted")?)
}
