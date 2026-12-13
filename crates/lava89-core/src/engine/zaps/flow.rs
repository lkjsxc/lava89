//! Structurally checked receipts for the zap flow. This is weaker than a
//! provider-authorized receipt: the signer is not yet shown to be the
//! recipient's LNURL provider, and nothing here proves the invoice was paid.
//! The amount is the BOLT11 invoice amount the signed request committed to.
use super::{MAX_MSAT, Sender, sender::payer};
use crate::store::Store;
use lava89_nips::{event::unique, zap::validate_receipt};
use lava89_protocol::NostrEvent;
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FlowReceipt {
    pub created_at: u64,
    pub payer: Sender,
    pub recipient: String,
    /// The receipt's own signer (the claimed Lightning provider).
    pub signer: String,
    pub payment_hash: String,
    pub event: Option<String>,
    pub address: Option<String>,
    pub amount_msat: u64,
}

/// Verdicts are a pure function of the signed event, keyed by its id, so a
/// kept verdict cannot go stale. Bound: MAX ids; past it only wanted ids stay.
pub const MAX: usize = 4096;
/// Each check is two Schnorr verifications and one invoice key recovery.
pub const PER_TICK: usize = 16;
#[derive(Default)]
pub struct Flow {
    verdicts: HashMap<String, Option<Arc<FlowReceipt>>>,
    revision: u64,
}
impl Flow {
    pub fn revision(&self) -> u64 {
        self.revision
    }
    /// None: not checked yet. Some(None): malformed.
    pub fn verdict(&self, id: &str) -> Option<Option<Arc<FlowReceipt>>> {
        self.verdicts.get(id).cloned()
    }
    /// Check up to PER_TICK unchecked ids, newest wanted first. True if any changed.
    pub fn advance(&mut self, store: &Store, wanted: &[String]) -> bool {
        let mut changed = false;
        let mut budget = PER_TICK;
        for id in wanted {
            if budget == 0 {
                break;
            }
            if self.verdicts.contains_key(id) {
                continue;
            }
            let Some(raw) = store.get(id) else { continue };
            self.verdicts.insert(id.clone(), check(&raw).map(Arc::new));
            budget -= 1;
            changed = true;
        }
        if self.verdicts.len() > MAX {
            let keep: HashSet<&String> = wanted.iter().collect();
            self.verdicts.retain(|id, _| keep.contains(id));
        }
        if changed {
            self.revision = self.revision.saturating_add(1);
        }
        changed
    }
}

/// Signature, embedded signed kind-9734 request, invoice signature, exact
/// description hash, request amount and p/e/a/P tag agreement must all hold.
pub fn check(raw: &NostrEvent) -> Option<FlowReceipt> {
    if raw.kind != 9735 {
        return None;
    }
    // Mainnet invoices only; test networks carry no comparable value.
    let pr = unique(&raw.tags, "bolt11").ok()??.to_ascii_lowercase();
    if !pr
        .strip_prefix("lnbc")
        .and_then(|s| s.bytes().next())
        .is_some_and(|b| b.is_ascii_digit())
    {
        return None;
    }
    let event = super::event(raw).ok()?;
    let validated = validate_receipt(&event, &raw.pubkey, None).ok()?;
    let amount_msat = validated.invoice.amount_msat()?;
    if amount_msat == 0 || amount_msat > MAX_MSAT {
        return None;
    }
    let details = &validated.details;
    Some(FlowReceipt {
        created_at: raw.created_at,
        payer: payer(&validated.request).ok()?,
        recipient: details.recipient.clone(),
        signer: raw.pubkey.clone(),
        payment_hash: lava89_nips::hex(validated.invoice.payment_hash()),
        event: details.event.clone(),
        address: details.address.as_ref().map(ToString::to_string),
        amount_msat,
    })
}

/// The public comment of the embedded request, bounded for display. Private
/// (DIP-03) zaps keep theirs encrypted, so nothing is returned.
pub fn comment(raw: &NostrEvent, receipt: &FlowReceipt) -> Option<String> {
    if matches!(receipt.payer, Sender::Private) {
        return None;
    }
    let description = unique(&raw.tags, "description").ok()??;
    let request = lava89_nips::event::Event::parse(description, super::MAX_RESPONSE_BYTES).ok()?;
    let text: String = request.data.content.trim().chars().take(500).collect();
    (!text.is_empty()).then_some(text)
}
