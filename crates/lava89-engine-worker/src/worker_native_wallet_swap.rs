//! Mint transport and cryptographic preparation. No mutation without a committed intent.
use super::*;
use lava89_core::engine::native_wallet as wallet;
use std::collections::BTreeSet;

pub(super) async fn post(
    job: &Job,
    mint: &str,
    path: &str,
    body: &Value,
) -> Result<Value, &'static str> {
    let endpoint = format!("{mint}/v1/{path}");
    let body = JsValue::from_str(&body.to_string());
    let response = crate::browser::http::request_for_signal(
        &endpoint,
        "application/json",
        256 * 1024,
        "POST",
        (Some(&body), Some("application/json"), None),
        10_000,
        Some(&job.signal),
    )
    .await
    .map_err(|_| "interrupted")?;
    if response.status != 200 || response.final_url != endpoint {
        return Err("interrupted");
    }
    serde_json::from_str(&response.body).map_err(|_| "interrupted")
}
pub(super) async fn states(
    job: &Job,
    journal: &journal::Journal,
) -> Result<Vec<String>, &'static str> {
    let ys = journal
        .inputs
        .iter()
        .map(|p| wallet::hash_to_curve(&p.secret).ok_or("invalid-event"))
        .collect::<Result<Vec<_>, _>>()?;
    let response = post(job, &journal.mint, "checkstate", &json!({"Ys":ys})).await?;
    let entries = response["states"].as_array().ok_or("interrupted")?;
    if entries.len() != ys.len() {
        return Err("interrupted");
    }
    ys.iter()
        .map(|y| {
            let mut found = entries.iter().filter(|v| v["Y"] == y.as_str());
            let state = found
                .next()
                .and_then(|v| v["state"].as_str())
                .ok_or("interrupted")?;
            if found.next().is_some() || !matches!(state, "UNSPENT" | "PENDING" | "SPENT") {
                return Err("interrupted");
            }
            Ok(state.into())
        })
        .collect()
}
pub(super) async fn keys(
    job: &Job,
    mint: &str,
    inputs: &[wallet::CashProof],
) -> Result<(Vec<wallet::Keyset>, usize), &'static str> {
    let sets = setup::get(job, mint, "keysets").await?;
    let rows = sets["keysets"].as_array().ok_or("invalid-mint")?;
    if rows.len() > 256 {
        return Err("limit");
    }
    let mut ids: BTreeSet<_> = inputs.iter().map(|p| p.id.clone()).collect();
    let active = rows
        .iter()
        .filter(|r| r["active"] == true && r["unit"] == "sat")
        .filter_map(|r| r["id"].as_str())
        .filter(|id| wallet::receive_id(id))
        .min()
        .ok_or("invalid-mint")?;
    ids.insert(active.to_owned());
    if ids.len() > 8 {
        return Err("limit");
    }
    let mut out = Vec::new();
    let mut active_index = 0;
    for id in ids {
        let mut matching = rows.iter().filter(|r| r["id"] == id);
        let meta = matching.next().ok_or("invalid-mint")?;
        if matching.next().is_some() || !wallet::receive_id(&id) {
            return Err("invalid-mint");
        }
        let material = setup::get(job, mint, &format!("keys/{id}")).await?;
        let entries = material["keysets"].as_array().ok_or("invalid-mint")?;
        if entries.len() != 1 {
            return Err("invalid-mint");
        }
        let set = wallet::keyset(meta, &entries[0], crate::measure::epoch_now() / 1000)
            .ok_or("invalid-mint")?;
        if id == active {
            active_index = out.len();
        }
        out.push(set);
    }
    Ok((out, active_index))
}
pub(super) async fn prepare(
    job: &Job,
    mut incoming: wallet::Nutzap,
    key: &lava89_nips::keys::SecretKey,
    relays: Vec<String>,
) -> Result<journal::Journal, &'static str> {
    let (sets, active_index) = keys(job, &incoming.mint, &incoming.proofs).await?;
    let active = &sets[active_index];
    if !active.active {
        return Err("invalid-mint");
    }
    let mut fee = 0u64;
    for proof in &mut incoming.proofs {
        let set = sets
            .iter()
            .find(|s| s.id == proof.id)
            .ok_or("invalid-mint")?;
        let k = set.keys.get(&proof.amount).ok_or("invalid-event")?;
        proof.verify(k).ok_or("invalid-event")?;
        proof
            .witness(key, &crate::browser::random_bytes()?)
            .ok_or("invalid-event")?;
        fee = fee.checked_add(set.fee).ok_or("limit")?;
    }
    let amount = incoming
        .amount
        .checked_sub(fee.div_ceil(1000))
        .ok_or("insufficient-funds")?;
    let denominations = wallet::denominations(amount, &active.keys).ok_or("invalid-mint")?;
    if denominations.len() > 16 {
        return Err("limit");
    }
    let mut outputs = Vec::new();
    for a in denominations {
        let output = wallet::OutputSecret::new(
            active.id.clone(),
            a,
            active.keys[&a].clone(),
            crate::browser::random_bytes()?,
            crate::browser::random_bytes()?,
        )
        .ok_or("internal")?;
        outputs.push(output);
    }
    let journal = journal::Journal {
        action: journal::Action::Receive,
        event: incoming.id,
        sender: incoming.sender,
        mint: incoming.mint,
        receiving: key.public_key(),
        inputs: incoming.proofs,
        outputs,
        proofs: None,
        publication: None,
        relays,
    };
    let states = states(job, &journal).await?;
    if states.iter().any(|s| s == "PENDING") {
        return Err("conflict");
    }
    if states.iter().any(|s| s == "SPENT") {
        return Err("invalid-event");
    }
    Ok(journal)
}
pub(super) fn outputs(journal: &journal::Journal) -> Vec<Value> {
    journal.outputs.iter().map(|o| o.blinded()).collect()
}
pub(super) fn unblind(
    journal: &journal::Journal,
    promises: &[Value],
) -> Result<Vec<wallet::CashProof>, &'static str> {
    if promises.len() != journal.outputs.len() {
        return Err("interrupted");
    }
    journal
        .outputs
        .iter()
        .zip(promises)
        .map(|(o, p)| {
            let p =
                serde_json::from_value::<wallet::Promise>(p.clone()).map_err(|_| "invalid-mint")?;
            o.unblind(p).ok_or("invalid-mint")
        })
        .collect()
}
pub(super) async fn restore(
    job: &Job,
    journal: &journal::Journal,
) -> Result<Option<Vec<wallet::CashProof>>, &'static str> {
    let requested = outputs(journal);
    let response = post(job, &journal.mint, "restore", &json!({"outputs":requested})).await?;
    let returned = response["outputs"].as_array().ok_or("interrupted")?;
    let signatures = response["signatures"]
        .as_array()
        .or_else(|| response["promises"].as_array())
        .ok_or("interrupted")?;
    if returned.len() != signatures.len() {
        return Err("interrupted");
    }
    if returned.is_empty() {
        return Ok(None);
    }
    let ordered = requested
        .iter()
        .map(|output| {
            let mut matches = returned.iter().enumerate().filter(|(_, v)| {
                v["B_"] == output["B_"]
                    && v["id"] == output["id"]
                    && v["amount"] == output["amount"]
            });
            let (index, _) = matches.next().ok_or("interrupted")?;
            if matches.next().is_some() {
                return Err("interrupted");
            }
            Ok(signatures[index].clone())
        })
        .collect::<Result<Vec<_>, _>>()?;
    if returned.len() != ordered.len() {
        return Err("interrupted");
    }
    unblind(journal, &ordered).map(Some)
}
pub(super) async fn execute(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    journal: &journal::Journal,
) -> Result<Vec<wallet::CashProof>, &'static str> {
    check(&host.borrow(), job)?;
    // Recover promises before even considering a swap. A completed operation
    // always restores the exact precommitted blinded outputs, not new ones.
    if let Some(proofs) = restore(job, journal).await? {
        return Ok(proofs);
    }
    let states = states(job, journal).await?;
    if states.iter().any(|s| s != "UNSPENT") {
        return Err("interrupted");
    }
    check(&host.borrow(), job)?;
    let response = post(
        job,
        &journal.mint,
        "swap",
        &json!({"inputs":journal.inputs,"outputs":outputs(journal)}),
    )
    .await?;
    let signatures = response["signatures"].as_array().ok_or("interrupted")?;
    unblind(journal, signatures)
}
