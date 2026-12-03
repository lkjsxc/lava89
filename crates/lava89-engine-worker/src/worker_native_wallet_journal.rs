//! One account-scoped encrypted intent slot. CAS updates commit before any swap or relay write.
use super::*;
use crate::browser::idb_drafts::{self, Change, Reply, Slot};
use lava89_core::engine::{accounts::secret::SecretText, native_wallet as wallet};
use lava89_protocol::NostrEvent;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub(super) struct Journal {
    pub event: String,
    pub sender: String,
    pub mint: String,
    pub receiving: String,
    pub inputs: Vec<wallet::CashProof>,
    pub outputs: Vec<wallet::OutputSecret>,
    pub proofs: Option<Vec<wallet::CashProof>>,
    pub publication: Option<Vec<NostrEvent>>,
    pub relays: Vec<String>,
}
impl Journal {
    pub fn amount(&self) -> u64 {
        self.outputs.iter().map(|o| o.amount).sum()
    }
    pub fn token(&self) -> Result<SecretText, &'static str> {
        let proofs = self.proofs.as_ref().ok_or("interrupted")?;
        Ok(SecretText::new(
            json!({"mint":self.mint,"unit":"sat","proofs":proofs,"del":[]}).to_string(),
        ))
    }
    fn validate(&self) -> bool {
        lava89_protocol::is_event_id(&self.event)
            && lava89_protocol::is_pubkey(&self.sender)
            && lava89_protocol::is_pubkey(&self.receiving)
            && wallet::mint_url(&self.mint).as_deref() == Some(&self.mint)
            && (1..=wallet::MAX_INPUTS).contains(&self.inputs.len())
            && (1..=16).contains(&self.outputs.len())
            && self
                .outputs
                .iter()
                .all(|o| o.amount.is_power_of_two() && o.amount <= (1 << 40))
            && self.relays.len() >= 2
            && self.relays.len() <= 3
            && self
                .relays
                .iter()
                .all(|r| lava89_core::engine::settings::strict_relay(r).as_deref() == Some(r))
            && self
                .proofs
                .as_ref()
                .is_none_or(|p| p.len() == self.outputs.len())
            && self
                .publication
                .as_ref()
                .is_none_or(|p| self.proofs.is_some() && p.len() == 2)
    }
}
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
    // The existing CAS helper aborts on deadline and rechecks authority in the
    // request callback and after commit. A committed journal may survive cancellation.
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
pub(super) async fn open(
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
pub(super) async fn save(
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
