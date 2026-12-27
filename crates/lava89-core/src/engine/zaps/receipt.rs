//! A receipt's sender and value are exposed only after provider authorization.
use super::{Binding, Failure, Provider, Result, Target, binding, receipt_fit::fits};
use crate::store::Store;
use lava89_nips::{
    event::{Event, unique},
    lnurl,
    zap::validate_receipt,
};
use lava89_protocol::NostrEvent;
use std::sync::Arc;

/// Compact historical authorization; no provider description or callback is copied.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, serde::Serialize, serde::Deserialize)]
pub struct IdentityProof {
    pub recipient: String,
    pub provider: String,
    pub profile: String,
    pub endpoint: String,
}
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct TrustedReceipt {
    pub id: String,
    pub sender: String,
    /// The signed outer key is not an identified payer for anonymous/private zaps.
    pub payer: super::Sender,
    pub recipient: String,
    pub provider: String,
    pub payment_hash: String,
    pub target: Target,
    pub amount_msat: u64,
    pub created_at: u64,
    #[serde(with = "proof_serde")]
    pub proof: Arc<IdentityProof>,
    pub provider_observed_at: u64,
    pub verified_at: u64,
}
impl TrustedReceipt {
    /// A provider cannot inflate totals by issuing duplicate receipts or targets.
    pub fn payment_key(&self) -> (String, String, String) {
        (
            self.provider.clone(),
            self.recipient.clone(),
            self.payment_hash.clone(),
        )
    }
    /// Once fully validated, a later profile/provider rotation does not revoke
    /// this historical observation. Retention is bounded by the raw receipt.
    /// A lease, not a decoded copy: totals and the zaps flow ask this per entry.
    pub fn retained(&self, store: &Store) -> bool {
        store.lease(&self.id).is_some()
    }
    /// Original signed comment, parsed only for visible rows; never duplicated in cache.
    pub fn comment(&self, store: &Store) -> Option<String> {
        if matches!(self.payer, super::Sender::Private) {
            return None;
        }
        self.request(store).map(|request| request.data.content)
    }
    pub(super) fn request(&self, store: &Store) -> Option<lava89_nips::event::Event> {
        let raw = store.get(&self.id)?;
        let json = unique(&raw.tags, "description").ok()??;
        lava89_nips::event::Event::parse(json, super::MAX_RESPONSE_BYTES).ok()
    }
}
pub fn receipt(
    store: &Store,
    raw: &NostrEvent,
    provider: Arc<Provider>,
    now: u64,
) -> Result<TrustedReceipt> {
    if now >= provider.expires_at {
        return Err(Failure::Expired);
    }
    let current = binding(store, &provider.binding.recipient)?;
    if current != provider.binding {
        return Err(Failure::Stale);
    }
    let raw = super::event(raw)?;
    if raw.data.pubkey != provider.nostr_pubkey {
        return Err(Failure::Untrusted);
    }
    read(store, &raw, &provider.binding, provider.observed_at, now)
}
/// What a receipt says while its recipient's wallet server cannot be asked: every check but the signer's. Anyone can
/// sign one, so it is shown as unverified and never counted (`Receipts::shown`).
pub(super) fn claim(
    store: &Store,
    raw: &NostrEvent,
    binding: &Binding,
    now: u64,
) -> Result<TrustedReceipt> {
    read(store, &super::event(raw)?, binding, 0, now)
}
fn read(
    store: &Store,
    raw: &Event,
    binding: &Binding,
    observed_at: u64,
    now: u64,
) -> Result<TrustedReceipt> {
    if raw.data.created_at > now.saturating_add(60) {
        return Err(Failure::Stale);
    }
    let pr = unique(&raw.data.tags, "bolt11")
        .map_err(|_| Failure::Rejected)?
        .ok_or(Failure::Rejected)?
        .to_ascii_lowercase();
    if !pr
        .strip_prefix("lnbc")
        .and_then(|s| s.bytes().next())
        .is_some_and(|b| b.is_ascii_digit())
    {
        return Err(Failure::Unsupported);
    }
    let validated = validate_receipt(raw, &raw.data.pubkey, None).map_err(|_| Failure::Rejected)?;
    let details = &validated.details;
    if details.recipient != binding.recipient {
        return Err(Failure::Rejected);
    }
    let claimed = details.lnurl.as_deref().and_then(claimed_endpoint);
    if claimed.is_some_and(|endpoint| !endpoint.eq_ignore_ascii_case(&binding.endpoint)) {
        return Err(Failure::Untrusted);
    }
    let target_value = match (&details.event, &details.address) {
        (Some(id), _) => Target::Event { id: id.clone() },
        // Live streams and many article apps name only the address. The split read is the revision held here.
        (None, Some(address)) => Target::Address {
            address: address.to_string(),
        },
        (None, None) => Target::Profile {
            pubkey: details.recipient.clone(),
        },
    };
    // The payment stands without the event it names: the row says the event is not here, and the receipt is held
    // against it when it arrives (Checked::provisional).
    fits(store, &target_value, &validated.request, details)?;
    let amount_msat = validated.invoice.amount_msat().ok_or(Failure::Rejected)?;
    if amount_msat == 0 {
        return Err(Failure::Rejected);
    }
    if amount_msat > super::MAX_MSAT {
        return Err(Failure::TooLarge);
    }
    // Historical receipts remain meaningful after the invoice expired.
    Ok(TrustedReceipt {
        id: raw.id.clone(),
        payer: super::sender::payer(&validated.request)?,
        sender: validated.request.data.pubkey,
        recipient: details.recipient.clone(),
        provider: raw.data.pubkey.clone(),
        payment_hash: lava89_nips::hex(validated.invoice.payment_hash()),
        target: target_value,
        amount_msat,
        created_at: raw.data.created_at,
        proof: Arc::new(IdentityProof {
            recipient: binding.recipient.clone(),
            provider: raw.data.pubkey.clone(),
            profile: binding.profile.clone(),
            endpoint: binding.endpoint.clone(),
        }),
        provider_observed_at: observed_at,
        verified_at: now,
    })
}

/// The pay endpoint a request's `lnurl` tag names: an LNURL, or the Lightning address or URL many clients send there.
/// A tag that names none says nothing about the recipient; NIP-57 only recommends comparing it.
fn claimed_endpoint(value: &str) -> Option<String> {
    let url = lnurl::decode(value)
        .ok()
        .or_else(|| Some(super::endpoint::address_endpoint(value).ok()?.0.to_string()))
        .unwrap_or_else(|| value.to_owned());
    Some(super::url::https(&url).ok()?.to_string())
}

mod proof_serde {
    use super::IdentityProof;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};
    use std::sync::Arc;
    pub fn serialize<S: Serializer>(
        proof: &Arc<IdentityProof>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        proof.as_ref().serialize(serializer)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Arc<IdentityProof>, D::Error> {
        IdentityProof::deserialize(deserializer).map(Arc::new)
    }
}
