//! Discover signed recipient policy, select whole local tokens, then prepare locked outputs.
use super::*;
use lava89_core::engine::native_wallet as wallet;

pub(super) async fn recipient(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    recipient: &str,
) -> Result<wallet::Info, &'static str> {
    let routes = {
        let h = host.borrow();
        check(&h, job)?;
        let routes = h
            .engine
            .account_relays(recipient)
            .map(|(_, entries)| {
                entries
                    .iter()
                    .filter(|e| e.write)
                    .map(|e| e.url.clone())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        if routes.is_empty() {
            h.engine.sync_write_relays(&job.account)
        } else {
            routes
        }
    };
    if routes.is_empty() || routes.len() > 3 {
        return Err("invalid-recipient");
    }
    let mut events = BTreeMap::new();
    for r in routes {
        let (found, complete) = network::read(&r, recipient, true, &job.signal).await;
        if !complete {
            return Err("invalid-recipient");
        }
        events.extend(found);
    }
    let event = events
        .values()
        .max_by(|a, b| {
            a.created_at
                .cmp(&b.created_at)
                .then_with(|| b.id.cmp(&a.id))
        })
        .ok_or("invalid-recipient")?;
    let mut info = wallet::info(&event.tags);
    // An omitted unit defaults to sat; an explicitly invalid unit must not.
    info.mints.retain(|m| {
        event.tags.iter().any(|t| {
            t.first().is_some_and(|v| v == "mint")
                && t.get(1) == Some(&m.url)
                && (t.len() == 2 || t[2..].iter().any(|u| u == "sat"))
        })
    });
    if info.phase != "ready"
        || info.relays.len() > 3
        || info.mints.len() > wallet::MAX_MINTS
        || event
            .tags
            .iter()
            .filter(|t| t.first().is_some_and(|v| v == "pubkey"))
            .count()
            != 1
    {
        return Err("invalid-recipient");
    }
    {
        let mut h = host.borrow_mut();
        check(&h, job)?;
        h.engine.enqueue("local-wallet".into(), event.clone());
        h.wake();
    }
    Ok(info)
}
pub(super) fn common_mints<'a>(
    loaded: &read::Loaded,
    info: &'a wallet::Info,
) -> Vec<&'a wallet::InfoMint> {
    let mut seen = std::collections::BTreeSet::new();
    info.mints
        .iter()
        .filter(|m| {
            let Some(url) = wallet::mint_url(&m.url) else {
                return false;
            };
            m.units.iter().any(|u| u == "sat")
                && loaded.info.mints.iter().any(|n| {
                    wallet::mint_url(&n.url).as_deref() == Some(&url)
                        && n.units.iter().any(|u| u == "sat")
                })
                && seen.insert(url)
        })
        .collect()
}
pub(super) async fn checked_keys(
    job: &Job,
    spend: &wallet::Spend,
    max_fee: u64,
    zero_output_fee: bool,
) -> Result<(Vec<wallet::Keyset>, usize, u64), &'static str> {
    let (sets, index) = swap::keys(job, &spend.mint, &spend.proofs).await?;
    let mut fee = 0u64;
    for p in &spend.proofs {
        let set = sets.iter().find(|s| s.id == p.id).ok_or("invalid-mint")?;
        p.verify(set.keys.get(&p.amount).ok_or("invalid-event")?)
            .ok_or("invalid-event")?;
        fee = fee.checked_add(set.fee).ok_or("limit")?;
    }
    let fee = fee.div_ceil(1000);
    if fee > max_fee || (zero_output_fee && sets[index].fee != 0) {
        return Err("fee-limit");
    }
    Ok((sets, index, fee))
}
pub(super) async fn prepare(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    loaded: &read::Loaded,
    raw: &Value,
) -> Result<journal::Journal, &'static str> {
    let recipient_id = raw["recipient"]
        .as_str()
        .filter(|p| lava89_protocol::is_pubkey(p) && *p != job.account)
        .ok_or("invalid-recipient")?;
    let amount = raw["amount"]
        .as_u64()
        .filter(|a| (1..=1 << 40).contains(a))
        .ok_or("limit")?;
    if raw["unit"] != "sat" {
        return Err("unsupported");
    }
    let target = if raw["event"].is_null() {
        None
    } else {
        Some(
            raw["event"]
                .as_str()
                .filter(|id| lava89_protocol::is_event_id(id))
                .ok_or("invalid-event")?
                .to_owned(),
        )
    };
    let comment = if raw["comment"].is_null() {
        ""
    } else {
        raw["comment"]
            .as_str()
            .filter(|s| s.len() <= if target.is_some() { 4096 } else { 1024 })
            .ok_or("limit")?
    };
    let info = recipient(host, job, recipient_id).await?;
    let recipient_key = info.pubkey.clone().ok_or("invalid-recipient")?;
    let max_fee = raw["maxFee"].as_u64().unwrap_or(0);
    if target.is_some() && max_fee != 0 {
        return Err("fee-limit");
    }
    if max_fee > 1 << 40 {
        return Err("limit");
    }
    let mut common = false;
    let mut refusal = "insufficient-funds";
    let mut choice = None;
    for m in common_mints(loaded, &info) {
        let Some(url) = wallet::mint_url(&m.url) else {
            continue;
        };
        common = true;
        match loaded.ledger.spend(&url, amount, max_fee) {
            Ok(spend) => match checked_keys(job, &spend, max_fee, target.is_some()).await {
                Ok((sets, index, fee)) => {
                    choice = Some((m.url.clone(), spend, sets, index, fee));
                    break;
                }
                Err(e) => refusal = e,
            },
            Err(e) if e != "insufficient-funds" => refusal = e,
            Err(_) => {}
        }
    }
    let (advertised, spend, sets, index, fee) =
        choice.ok_or(if common { refusal } else { "no-common-mint" })?;
    let change = spend
        .amount
        .checked_sub(amount)
        .and_then(|v| v.checked_sub(fee))
        .ok_or("insufficient-funds")?;
    if target.is_some() {
        let mut h = host.borrow_mut();
        check(&h, job)?;
        h.engine
            .zaps
            .receipts
            .nutzaps
            .seed_keys(&spend.mint, sets[index].clone());
    }
    let mut outputs = deposit::outputs(&sets[index], amount, Some(&recipient_key))?;
    let count = outputs.len();
    outputs.extend(deposit::outputs(&sets[index], change, None)?);
    if outputs.len() > 16 {
        return Err("limit");
    }
    let j = journal::Journal {
        action: journal::Action::Send {
            recipient: recipient_id.into(),
            recipient_key,
            recipient_relays: info.relays,
            advertised,
            target,
            comment: comment.into(),
            count,
            deleted: spend.deleted,
        },
        event: deposit::operation_id()?,
        sender: job.account.clone(),
        receiving: loaded.info.pubkey.clone().ok_or("conflict")?,
        mint: spend.mint,
        inputs: spend.proofs,
        outputs,
        proofs: None,
        publication: None,
        relays: receive::writes(host, job, loaded)?,
    };
    let states = swap::states(job, &j).await?;
    if states.iter().any(|s| s != "UNSPENT") {
        return Err("conflict");
    }
    Ok(j)
}
