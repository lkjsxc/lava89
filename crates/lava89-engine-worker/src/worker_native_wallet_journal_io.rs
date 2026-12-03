use super::*;
async fn access(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    change: Change,
) -> Result<Reply, &'static str> {
    let db = {
        let h = host.borrow();
        check(&h, job)?;
        h.db.clone().ok_or("internal")?
    };
    let weak = Rc::downgrade(host);
    let signal = job.signal.clone();
    let account = job.account.clone();
    let client = job.client;
    let authority_epoch = job.authority;
    let generation = job.generation;
    let live: idb_drafts::Live = Rc::new(move || {
        let host = weak.upgrade().ok_or("offline")?;
        let h = host.borrow();
        if signal.aborted()
            || h.native_wallet.generation != generation
            || authority(&h, client, &account) != Some(authority_epoch)
        {
            return Err("offline");
        }
        Ok(())
    });
    // CAS rechecks authority before and after commit; the journal may survive cancellation.
    let track: idb_drafts::Track = Rc::new(|_| {});
    let result = idb_drafts::run_key(
        &db,
        &job.account,
        format!("native-wallet-journal-v1:{}", job.account),
        change,
        10_000,
        live,
        track,
    )
    .await?;
    check(&host.borrow(), job)?;
    Ok(result)
}
pub(in super::super) async fn open(
    host: &Rc<RefCell<Host>>,
    job: &Job,
) -> Result<(Slot, Option<Journal>), &'static str> {
    let Reply::Read(slot) = access(
        host,
        job,
        Change::Read {
            fresh_generation: lava89_nips::hex(&crate::browser::random_bytes::<16>()?),
        },
    )
    .await?
    else {
        return Err("internal");
    };
    let journal = if let Some(raw) = slot.raw.as_ref().filter(|raw| !raw.is_empty()) {
        if raw.len() > 128 * 1024 {
            return Err("limit");
        }
        let plaintext = read::decrypt(host, job, raw).await?;
        let journal: Journal = serde_json::from_str(&plaintext).map_err(|_| "interrupted")?;
        if !journal.validate() {
            return Err("interrupted");
        }
        Some(journal)
    } else {
        None
    };
    Ok((slot, journal))
}
pub(in super::super) async fn save(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    slot: &mut Slot,
    journal: Option<&Journal>,
) -> Result<(), &'static str> {
    let value = if let Some(journal) = journal {
        if !journal.validate() {
            return Err("internal");
        }
        let plaintext = SecretText::new(serde_json::to_string(journal).map_err(|_| "internal")?);
        if plaintext.len() > 60 * 1024 {
            return Err("limit");
        }
        setup_signer::encrypt(host, job, &plaintext).await?
    } else {
        String::new()
    };
    let Reply::Compared(true) = access(
        host,
        job,
        Change::Compare {
            generation: slot.generation.clone(),
            expected: slot.raw.clone(),
            value: value.clone(),
        },
    )
    .await?
    else {
        return Err("conflict");
    };
    slot.raw = Some(value);
    Ok(())
}
