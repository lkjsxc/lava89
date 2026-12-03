use super::*;
use lava89_core::engine::accounts::secret::SecretText;
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};

pub(super) async fn encrypt(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    plaintext: &SecretText,
) -> Result<String, &'static str> {
    let remote = {
        let h = host.borrow();
        check(&h, job)?;
        if let Some(value) = h.accounts.crypt(
            &job.account,
            &job.account,
            "nip44.encrypt",
            plaintext,
            &crate::browser::random_bytes()?,
        )? {
            return Ok(value);
        }
        h.accounts.remote(&job.account).ok_or("unsupported")?
    };
    let ciphertext = bunker::call(
        host,
        &remote,
        bunker::Call {
            client: job.client,
            account: Some(&job.account),
            captured: None,
            action_req: None,
            method: "nip44_encrypt",
            ms: 30_000,
            private: true,
            signal: Some(&job.signal),
        },
        vec![job.account.clone(), plaintext.to_string()],
    )
    .await?;
    check(&host.borrow(), job)?;
    // Refuse a signer that returns plaintext or a ciphertext for a different payload.
    if ciphertext.contains(&**plaintext)
        || *read::decrypt(host, job, &ciphertext).await? != **plaintext
    {
        return Err("signer-refused");
    }
    Ok(ciphertext)
}

pub(super) async fn sign(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    event: UnsignedNostrEvent,
) -> Result<NostrEvent, &'static str> {
    let remote = {
        let h = host.borrow();
        check(&h, job)?;
        if let Some(remote) = h.accounts.remote(&job.account) {
            remote
        } else {
            return h.accounts.sign(&event)?.ok_or("unsupported");
        }
    };
    let data = serde_json::to_string(&event).map_err(|_| "internal")?;
    let raw = bunker::call(
        host,
        &remote,
        bunker::Call {
            client: job.client,
            account: Some(&job.account),
            captured: None,
            action_req: None,
            method: "sign_event",
            ms: 30_000,
            private: true,
            signal: Some(&job.signal),
        },
        vec![data],
    )
    .await?;
    check(&host.borrow(), job)?;
    let signed =
        lava89_protocol::parse_nostr_event_json(&raw, None).map_err(|_| "signer-refused")?;
    lava89_core::actions::validate_signed_event(&event, &signed).map_err(|_| "signer-refused")?;
    Ok(signed)
}

pub(super) async fn prepare_events(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    mints: &[lava89_core::engine::native_wallet::MintPreview],
    relays: &[String],
) -> Result<(NostrEvent, NostrEvent), &'static str> {
    use lava89_core::engine::native_wallet as wallet;
    let (key, public) = (0..32)
        .find_map(|_| wallet::setup_key(crate::browser::random_bytes().ok()?, &job.account))
        .ok_or("internal")?;
    let mut private = vec![vec![SecretText::new("privkey".into()), key]];
    let mut tags = vec![vec!["pubkey".into(), public]];
    for m in mints {
        private.push(vec![
            SecretText::new("mint".into()),
            SecretText::new(m.url.clone()),
        ]);
        tags.push(vec!["mint".into(), m.url.clone(), "sat".into()]);
    }
    for r in relays {
        tags.push(vec!["relay".into(), r.clone()]);
    }
    let plaintext = SecretText::new(serde_json::to_string(&private).map_err(|_| "internal")?);
    drop(private);
    let ciphertext = encrypt(host, job, &plaintext).await?;
    drop(plaintext);
    let at = crate::measure::epoch_now() / 1000;
    let make = |kind, tags, content| UnsignedNostrEvent {
        pubkey: job.account.clone(),
        created_at: at,
        kind,
        tags,
        content,
    };
    let wallet = sign(host, job, make(17375, vec![], ciphertext)).await?;
    let info = sign(host, job, make(10019, tags, String::new())).await?;
    Ok((wallet, info))
}
