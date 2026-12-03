use super::*;
use crate::browser::idb_drafts::{self, Change, Reply, Slot};
use lava89_core::engine::{accounts::secret::SecretText, native_wallet as wallet};
use lava89_protocol::NostrEvent;
use serde::{Deserialize, Serialize};
#[derive(Default, Serialize, Deserialize)]
pub(super) enum Action {
    #[default]
    Receive,
    Deposit {
        quote: Option<Quote>,
    },
    Send {
        recipient: String,
        recipient_key: String,
        recipient_relays: Vec<String>,
        advertised: String,
        target: Option<String>,
        comment: String,
        count: usize,
        deleted: Vec<String>,
    },
}
#[derive(Serialize, Deserialize)]
pub(super) struct Quote {
    pub id: String,
    pub invoice: String,
    pub expiry: u64,
}
#[derive(Serialize, Deserialize)]
pub(super) struct Journal {
    #[serde(default)]
    pub action: Action,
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
        self.outputs
            .iter()
            .take(self.send_count().unwrap_or(self.outputs.len()))
            .map(|o| o.amount)
            .sum()
    }
    pub fn kind(&self) -> &'static str {
        match self.action {
            Action::Receive => "redeem",
            Action::Deposit { .. } => "deposit",
            Action::Send { .. } => "send",
        }
    }
    pub fn send_count(&self) -> Option<usize> {
        if let Action::Send { count, .. } = &self.action {
            Some(*count)
        } else {
            None
        }
    }
    pub fn token(&self) -> Result<SecretText, &'static str> {
        let proofs = self.proofs.as_ref().ok_or("interrupted")?;
        let (proofs, deleted) = match &self.action {
            Action::Send { count, deleted, .. } => (&proofs[*count..], deleted.as_slice()),
            _ => (proofs.as_slice(), &[][..]),
        };
        Ok(SecretText::new(
            json!({"mint":self.mint,"unit":"sat","proofs":proofs,"del":deleted}).to_string(),
        ))
    }
    fn validate(&self) -> bool {
        lava89_protocol::is_event_id(&self.event)
            && lava89_protocol::is_pubkey(&self.sender)
            && lava89_protocol::is_pubkey(&self.receiving)
            && wallet::mint_url(&self.mint).as_deref() == Some(&self.mint)
            && self.inputs.len() <= wallet::MAX_INPUTS
            && match &self.action {
                Action::Receive => !self.inputs.is_empty(),
                Action::Deposit { quote } => {
                    self.inputs.is_empty()
                        && quote.as_ref().is_none_or(|q| {
                            super::deposit::valid_quote_id(&q.id)
                                && !q.invoice.is_empty()
                                && q.invoice.len() <= 8192
                        })
                }
                Action::Send {
                    recipient,
                    recipient_key,
                    recipient_relays,
                    advertised,
                    target,
                    comment,
                    count,
                    deleted,
                } => {
                    !self.inputs.is_empty()
                        && lava89_protocol::is_pubkey(recipient)
                        && lava89_protocol::is_pubkey(recipient_key)
                        && (1..=3).contains(&recipient_relays.len())
                        && recipient_relays.iter().all(|r| {
                            lava89_core::engine::settings::strict_relay(r).as_deref() == Some(r)
                        })
                        && wallet::mint_url(advertised).as_deref() == Some(&self.mint)
                        && target
                            .as_ref()
                            .is_none_or(|id| lava89_protocol::is_event_id(id))
                        && comment.len() <= if target.is_some() { 4096 } else { 1024 }
                        && (1..=self.outputs.len()).contains(count)
                        && !deleted.is_empty()
                        && deleted.len() <= wallet::MAX_INPUTS
                        && deleted.iter().all(|id| lava89_protocol::is_event_id(id))
                }
            }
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
            && self.publication.as_ref().is_none_or(|p| {
                (self.proofs.is_some()
                    && p.len() == if self.send_count().is_some() { 4 } else { 2 })
                    || (self.proofs.is_none()
                        && matches!(self.action, Action::Deposit { quote: Some(_) })
                        && p.len() == 1
                        && p[0].kind == 7376)
            })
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
