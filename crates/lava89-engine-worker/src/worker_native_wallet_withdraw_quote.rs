//! Signed invoice and bounded fee preview. A preview never reserves or spends proofs.
use super::*;
use lava89_core::engine::native_wallet as wallet;
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Preview {
    pub operation: String,
    pub quote_id: String,
    pub mint: String,
    pub invoice: String,
    pub amount: u64,
    pub network_fee: u64,
    pub mint_fee: u64,
    pub expires_at: u64,
    pub invoice_expires_at: u64,
    pub description: Option<String>,
    pub affordable: bool,
}
impl Preview {
    pub fn valid(&self) -> bool {
        lava89_protocol::is_event_id(&self.operation)
            && deposit::valid_quote_id(&self.quote_id)
            && wallet::mint_url(&self.mint).as_deref() == Some(&self.mint)
            && self.invoice.len() <= 8192
            && (1..=1 << 40).contains(&self.amount)
            && self.network_fee <= 1 << 40
            && self.mint_fee <= 1 << 40
            && self.expires_at <= self.invoice_expires_at
    }
    pub fn matches(&self, v: &Value) -> bool {
        v["quote"] == self.quote_id
            && v["amount"] == self.amount
            && v["fee_reserve"] == self.network_fee
    }
}
fn invoice(raw: &Value) -> Result<(String, u64, u64, Option<String>), &'static str> {
    let encoded = raw["invoice"].as_str().ok_or("invalid-invoice")?.trim();
    let encoded = if encoded
        .get(..10)
        .is_some_and(|p| p.eq_ignore_ascii_case("lightning:"))
    {
        &encoded[10..]
    } else {
        encoded
    };
    if encoded.len() > 8192 {
        return Err("invalid-invoice");
    }
    let parsed = lava89_nips::invoice::Invoice::parse(encoded).map_err(|_| "invalid-invoice")?;
    let lower = encoded.to_ascii_lowercase();
    if !lower.starts_with("lnbc") || lower.starts_with("lnbcrt") {
        return Err("invoice-network");
    }
    let amount = parsed
        .amount_msat()
        .ok_or("invoice-no-amount")?
        .div_ceil(1000);
    if !(1..=1 << 40).contains(&amount) {
        return Err("invalid-invoice");
    }
    let expires = parsed
        .timestamp()
        .saturating_add(parsed.expiry())
        .saturating_mul(1000);
    if expires <= crate::measure::epoch_now() {
        return Err("invoice-expired");
    }
    Ok((
        lower,
        amount,
        expires,
        parsed.description().map(str::to_owned),
    ))
}
pub(super) async fn selection(
    job: &Job,
    loaded: &read::Loaded,
    mint: &str,
    amount: u64,
    reserve: u64,
) -> Result<(wallet::Spend, wallet::Keyset, u64), &'static str> {
    let target = amount.checked_add(reserve).ok_or("limit")?;
    let initial = loaded.ledger.spend(mint, target, 0)?;
    let (mut sets, index, fee) = send::checked_keys(job, &initial, 1 << 40, false).await?;
    if initial.amount >= target + fee {
        return Ok((initial, sets.swap_remove(index), fee));
    }
    let spend = loaded.ledger.spend_capacity(mint)?;
    let (mut sets, index, fee) = send::checked_keys(job, &spend, 1 << 40, false).await?;
    if spend.amount < target + fee {
        return Err("insufficient-funds");
    }
    Ok((spend, sets.swap_remove(index), fee))
}
pub(super) async fn preview(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    loaded: &read::Loaded,
    raw: &Value,
) -> Result<Preview, &'static str> {
    let (invoice, amount, invoice_expires_at, description) = invoice(raw)?;
    if loaded.ledger.partial || loaded.info.phase != "ready" {
        return Err("conflict");
    }
    let mut best: Option<Preview> = None;
    let mut insufficient = false;
    for mint in loaded.info.mints.iter().take(wallet::MAX_MINTS) {
        check(&host.borrow(), job)?;
        if !mint.units.iter().any(|u| u == "sat") {
            continue;
        }
        let Some(url) = wallet::mint_url(&mint.url) else {
            continue;
        };
        if loaded.ledger.spend(&url, amount, 0).is_err() {
            insufficient = true;
            continue;
        }
        let Ok(v) = swap::post(
            job,
            &url,
            "melt/quote/bolt11",
            &json!({"request":invoice,"unit":"sat"}),
        )
        .await
        else {
            continue;
        };
        let Some(id) = v["quote"].as_str().filter(|id| deposit::valid_quote_id(id)) else {
            continue;
        };
        let Some(reserve) = v["fee_reserve"].as_u64().filter(|r| *r <= 1 << 40) else {
            continue;
        };
        let now = crate::measure::epoch_now();
        let Some(expiry) = v["expiry"].as_u64() else {
            continue;
        };
        let expires_at = expiry
            .saturating_mul(1000)
            .min(invoice_expires_at)
            .min(now + 120_000);
        if v["amount"] != amount || v["state"] != "UNPAID" || expires_at <= now {
            continue;
        }
        let (mint_fee, affordable) = match selection(job, loaded, &url, amount, reserve).await {
            Ok((spend, _, fee))
                if wallet::melt::melt_blank_count(spend.amount, amount, fee).is_some() =>
            {
                (fee, true)
            }
            Ok(_) => continue,
            Err("insufficient-funds" | "limit") => {
                insufficient = true;
                // No fee estimate is invented for an infeasible selection.
                continue;
            }
            Err(_) => continue,
        };
        let candidate = Preview {
            operation: deposit::operation_id()?,
            quote_id: id.into(),
            mint: url,
            invoice: invoice.clone(),
            amount,
            network_fee: reserve,
            mint_fee,
            expires_at,
            invoice_expires_at,
            description: description.clone(),
            affordable,
        };
        if best.as_ref().is_none_or(|b| {
            (reserve, mint_fee, &candidate.mint) < (b.network_fee, b.mint_fee, &b.mint)
        }) {
            best = Some(candidate);
        }
    }
    best.ok_or(if insufficient {
        "insufficient-funds"
    } else {
        "invalid-mint"
    })
}
