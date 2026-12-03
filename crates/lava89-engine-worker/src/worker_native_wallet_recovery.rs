//! Durable proof and publication recovery.
use super::*;
use lava89_core::engine::accounts::secret::SecretText;
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};
async fn publish_events(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    j: &journal::Journal,
) -> Result<(), &'static str> {
    let events = j.publication.as_ref().ok_or("interrupted")?;
    for url in &j.relays {
        for event in events {
            check(&host.borrow(), job)?;
            // Relays may reject a duplicate event; exact readback is authoritative.
            let _ = publication::publish(url, event, &job.signal).await;
        }
        let (found, complete) = network::read(url, &job.account, false, &job.signal).await;
        if !complete || events.iter().any(|e| !found.contains_key(&e.id)) {
            return Err("interrupted");
        }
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
    let history = SecretText::new(
        json!([
            ["direction", "in"],
            ["amount", &j.amount().to_string()],
            ["unit", "sat"],
            ["e", &token.id, &j.relays[0], "created"]
        ])
        .to_string(),
    );
    let history = setup_signer::encrypt(host, job, &history).await?;
    let history = setup_signer::sign(
        host,
        job,
        make(
            7376,
            vec![
                vec![
                    "e".into(),
                    j.event.clone(),
                    j.relays[0].clone(),
                    "redeemed".into(),
                ],
                vec!["p".into(), j.sender.clone()],
            ],
            history,
        ),
    )
    .await?;
    Ok(vec![token, history])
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
        let proofs = swap::execute(host, job, j).await?;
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
