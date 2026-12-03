//! NUT-05/08: blank outputs are committed before the only melt dispatch.
use super::*;
use lava89_core::engine::native_wallet as wallet;

pub(super) fn outputs(j: &journal::Journal) -> Vec<Value> {
    j.outputs
        .iter()
        .map(|o| json!({"id":o.id,"amount":0,"B_":o.b}))
        .collect()
}
pub(super) async fn status(job: &Job, q: &withdraw_quote::Preview) -> Result<Value, &'static str> {
    let value = setup::get(job, &q.mint, &format!("melt/quote/bolt11/{}", q.quote_id)).await?;
    if !q.matches(&value) {
        return Err("interrupted");
    }
    Ok(value)
}
fn change(
    j: &journal::Journal,
    promises: &[Value],
    keys: &BTreeMap<u64, String>,
) -> Result<Vec<wallet::CashProof>, &'static str> {
    if promises.len() > j.outputs.len() {
        return Err("interrupted");
    }
    j.outputs
        .iter()
        .zip(promises)
        .map(|(o, v)| {
            let signature: wallet::Promise =
                serde_json::from_value(v.clone()).map_err(|_| "invalid-mint")?;
            let mut output = o.clone();
            output.amount = signature.amount;
            output.key = keys.get(&signature.amount).ok_or("invalid-mint")?.clone();
            output.unblind(signature).ok_or("invalid-mint")
        })
        .collect()
}
async fn restored(
    job: &Job,
    j: &journal::Journal,
    keys: &BTreeMap<u64, String>,
) -> Result<Vec<wallet::CashProof>, &'static str> {
    if j.outputs.is_empty() {
        return Ok(vec![]);
    }
    let v = swap::post(job, &j.mint, "restore", &json!({"outputs":outputs(j)})).await?;
    let returned = v["outputs"].as_array().ok_or("interrupted")?;
    let signatures = v["signatures"]
        .as_array()
        .or_else(|| v["promises"].as_array())
        .ok_or("interrupted")?;
    if returned.len() != signatures.len() || returned.len() > j.outputs.len() {
        return Err("interrupted");
    }
    // Restore uses the actual B_ identity, not the amount of the original blank.
    let mut ordered = Vec::new();
    for (i, o) in j.outputs.iter().enumerate() {
        let matches = returned
            .iter()
            .enumerate()
            .filter(|(_, row)| row["B_"] == o.b && row["id"] == o.id)
            .collect::<Vec<_>>();
        if matches.is_empty() {
            break;
        }
        if matches.len() != 1 || i >= signatures.len() {
            return Err("interrupted");
        }
        let (index, row) = matches[0];
        if row["amount"] != signatures[index]["amount"] {
            return Err("interrupted");
        }
        ordered.push(signatures[index].clone());
    }
    if ordered.len() != returned.len() {
        return Err("interrupted");
    }
    change(j, &ordered, keys)
}
pub(super) enum Outcome {
    Paid(Vec<wallet::CashProof>, u64),
    Failed,
    Pending,
}
pub(super) async fn resolve(
    job: &Job,
    j: &journal::Journal,
    dispatch: bool,
) -> Result<Outcome, &'static str> {
    let journal::Action::Withdraw { quote, keys, .. } = &j.action else {
        return Err("internal");
    };
    let v = if dispatch {
        // A lost response is not failure. Inspect quote state on the next watch.
        match swap::post(
            job,
            &j.mint,
            "melt/bolt11",
            &json!({"quote":quote.quote_id,"inputs":j.inputs,"outputs":outputs(j)}),
        )
        .await
        {
            Ok(v) if quote.matches(&v) => v,
            _ => status(job, quote).await?,
        }
    } else {
        status(job, quote).await?
    };
    let state = v["state"].as_str().ok_or("interrupted")?;
    let inputs = if state == "PENDING" {
        vec![]
    } else {
        swap::states(job, j).await?
    };
    use wallet::melt::MeltDisposition::*;
    match wallet::melt::melt_disposition(state, &inputs).ok_or("interrupted")? {
        Pending => Ok(Outcome::Pending),
        Failed => Ok(Outcome::Failed),
        Paid => {
            let proofs = match v["change"].as_array() {
                Some(promises) => change(j, promises, keys)?,
                None => restored(job, j, keys).await?,
            };
            let value = j.inputs.iter().map(|p| p.amount).sum::<u64>();
            let returned = proofs.iter().map(|p| p.amount).sum::<u64>();
            let fee = wallet::melt::melt_fee(
                value,
                quote.amount,
                returned,
                quote.mint_fee,
                quote.network_fee,
            )
            .ok_or("interrupted")?;
            Ok(Outcome::Paid(proofs, fee))
        }
    }
}
