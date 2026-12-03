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
    Withdraw {
        quote: withdraw_quote::Preview,
        deleted: Vec<String>,
        keys: BTreeMap<u64, String>,
        fee: Option<u64>,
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
        if let Action::Withdraw { quote, .. } = &self.action {
            return quote.amount;
        }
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
            Action::Withdraw { .. } => "withdraw",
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
            Action::Withdraw { deleted, .. } => (proofs.as_slice(), deleted.as_slice()),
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
                Action::Withdraw {
                    quote,
                    deleted,
                    keys,
                    fee,
                } => {
                    quote.valid()
                        && quote.affordable
                        && quote.operation == self.event
                        && quote.mint == self.mint
                        && !self.inputs.is_empty()
                        && !deleted.is_empty()
                        && deleted.len() <= wallet::MAX_INPUTS
                        && deleted.iter().all(|id| lava89_protocol::is_event_id(id))
                        && !keys.is_empty()
                        && keys.len() <= 64
                        && fee.is_some() == self.proofs.is_some()
                        && fee.is_none_or(|v| {
                            v >= quote.mint_fee && v <= quote.mint_fee + quote.network_fee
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
            && self.outputs.len() <= 16
            && (!self.outputs.is_empty() || self.kind() == "withdraw")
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
            && self.proofs.as_ref().is_none_or(|p| {
                if self.kind() == "withdraw" {
                    p.len() <= self.outputs.len()
                } else {
                    p.len() == self.outputs.len()
                }
            })
            && self.publication.as_ref().is_none_or(|p| {
                (self.proofs.is_some()
                    && p.len()
                        == match self.kind() {
                            "send" => 4,
                            "withdraw" => 3,
                            _ => 2,
                        })
                    || (self.proofs.is_none()
                        && matches!(self.action, Action::Deposit { quote: Some(_) })
                        && p.len() == 1
                        && p[0].kind == 7376)
            })
    }
}
#[path = "worker_native_wallet_journal_io.rs"]
mod io;
pub(super) use io::{open, save};
