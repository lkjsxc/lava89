//! Durable proof and publication recovery.
use super::*;
use lava89_core::engine::accounts::secret::SecretText;
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};
pub(super) async fn publish_events(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    j: &journal::Journal,
) -> Result<(), &'static str> {
    let events = j.publication.as_ref().ok_or("interrupted")?;
    let wallet_events = if let journal::Action::Send {
        recipient,
        recipient_relays,
        ..
    } = &j.action
    {
        let event = events.last().ok_or("interrupted")?;
        for url in recipient_relays {
            check(&host.borrow(), job)?;
            let _ = publication::publish(url, event, &job.signal).await;
            if !network::sent(url, recipient, &event.id, &job.signal).await {
                return Err("interrupted");
            }
        }
        &events[..events.len() - 1]
    } else {
        events.as_slice()
    };
    for url in &j.relays {
        for event in wallet_events {
            check(&host.borrow(), job)?;
            // Relays may reject a duplicate event; exact readback is authoritative.
            let _ = publication::publish(url, event, &job.signal).await;
        }
        let (found, complete) = network::read(url, &job.account, false, &job.signal).await;
        if !complete || wallet_events.iter().any(|e| !found.contains_key(&e.id)) {
            return Err("interrupted");
        }
    }
    if let Some(event) = events
        .last()
        .filter(|e| e.kind == 9321 && e.tags.iter().any(|t| t.first().is_some_and(|v| v == "e")))
    {
        let mut h = host.borrow_mut();
        check(&h, job)?;
        h.engine.enqueue("local-wallet".into(), event.clone());
        h.wake();
    }
    Ok(())
}
async fn signed_events(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    j: &journal::Journal,
) -> Result<Vec<NostrEvent>, &'static str> {
    let at = crate::measure::epoch_now() / 1000;
    let make = |kind, tags, content| UnsignedNostrEvent {
        pubkey: job.account.clone(),
        created_at: at,
        kind,
        tags,
        content,
    };
    let token = setup_signer::encrypt(host, job, &j.token()?).await?;
    let token = setup_signer::sign(host, job, make(7375, vec![], token)).await?;
    let mut tags = vec![
        vec![
            "direction".into(),
            if j.send_count().is_some() {
                "out".into()
            } else {
                "in".into()
            },
        ],
        vec!["amount".into(), j.amount().to_string()],
        vec!["unit".into(), "sat".into()],
        vec![
            "e".into(),
            token.id.clone(),
            j.relays[0].clone(),
            "created".into(),
        ],
    ];
    let mut public = vec![];
    let mut deletion = None;
    let mut payment = None;
    match &j.action {
        journal::Action::Withdraw { .. } => return Err("internal"),
        journal::Action::Receive => {
            public.push(vec![
                "e".into(),
                j.event.clone(),
                j.relays[0].clone(),
                "redeemed".into(),
            ]);
            public.push(vec!["p".into(), j.sender.clone()]);
        }
        journal::Action::Deposit { .. } => tags.push(vec!["method".into(), "lightning".into()]),
        journal::Action::Send {
            recipient,
            recipient_relays,
            advertised,
            target,
            comment,
            count,
            deleted,
            ..
        } => {
            tags.push(vec!["p".into(), recipient.clone()]);
            let mut pay_tags = vec![
                vec!["p".into(), recipient.clone()],
                vec!["u".into(), advertised.clone()],
                vec!["unit".into(), "sat".into()],
            ];
            if let Some(id) = target {
                pay_tags.push(vec!["e".into(), id.clone()]);
            }
            for proof in &j.proofs.as_ref().ok_or("interrupted")?[..*count] {
                pay_tags.push(vec![
                    "proof".into(),
                    serde_json::to_string(proof).map_err(|_| "internal")?,
                ]);
            }
            let zap = setup_signer::sign(host, job, make(9321, pay_tags, comment.clone())).await?;
            tags.push(vec![
                "e".into(),
                zap.id.clone(),
                recipient_relays[0].clone(),
                "sent".into(),
            ]);
            for id in deleted {
                tags.push(vec![
                    "e".into(),
                    id.clone(),
                    j.relays[0].clone(),
                    "destroyed".into(),
                ]);
            }
            let mut del_tags = vec![vec!["k".into(), "7375".into()]];
            del_tags.extend(deleted.iter().map(|id| vec!["e".into(), id.clone()]));
            deletion = Some(setup_signer::sign(host, job, make(5, del_tags, String::new())).await?);
            payment = Some(zap);
        }
    }
    let history = SecretText::new(json!(tags).to_string());
    let history = setup_signer::encrypt(host, job, &history).await?;
    let history = setup_signer::sign(host, job, make(7376, public, history)).await?;
    let mut events = vec![token];
    events.extend(deletion);
    events.push(history);
    events.extend(payment);
    Ok(events)
}
// Persist a single encrypted, zero-value history event before publication. A lost
// acknowledgement must never turn an expired quote back into a mint operation.
async fn expire(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    slot: &mut crate::browser::idb_drafts::Slot,
    j: &mut journal::Journal,
) -> Result<(), &'static str> {
    if j.publication.is_none() {
        let tags = json!([
            ["direction", "in"],
            ["amount", "0"],
            ["unit", "sat"],
            ["method", "lightning"],
            ["status", "expired"]
        ]);
        let content = setup_signer::encrypt(host, job, &SecretText::new(tags.to_string())).await?;
        let event = setup_signer::sign(
            host,
            job,
            UnsignedNostrEvent {
                pubkey: job.account.clone(),
                created_at: crate::measure::epoch_now() / 1000,
                kind: 7376,
                tags: vec![],
                content,
            },
        )
        .await?;
        j.publication = Some(vec![event]);
        if let Err(e) = journal::save(host, job, slot, Some(j)).await {
            j.publication = None;
            return Err(e);
        }
    }
    publish_events(host, job, j).await?;
    Err("quote-expired")
}
pub(super) async fn resume(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    loaded: &read::Loaded,
    slot: &mut crate::browser::idb_drafts::Slot,
    j: &mut journal::Journal,
) -> Result<(), &'static str> {
    if !super::receive::trusted(loaded, j) || super::receive::writes(host, job, loaded)? != j.relays
    {
        return Err("conflict");
    }
    if j.proofs.is_none() {
        let proofs = if matches!(j.action, journal::Action::Deposit { .. }) {
            if j.publication.is_some() {
                return expire(host, job, slot, j).await;
            }
            match deposit::execute(host, job, slot, j).await {
                Err("quote-expired") => return expire(host, job, slot, j).await,
                other => other?,
            }
        } else {
            swap::execute(host, job, j).await?
        };
        j.proofs = Some(proofs);
        // Keep in-memory state at the committed version if storage fails.
        if let Err(error) = journal::save(host, job, slot, Some(j)).await {
            j.proofs = None;
            return Err(error);
        }
    }
    if j.publication.is_none() {
        j.publication = Some(signed_events(host, job, j).await?);
        if let Err(error) = journal::save(host, job, slot, Some(j)).await {
            j.publication = None;
            return Err(error);
        }
    }
    publish_events(host, job, j).await
}
