//! Bounded LNURL discovery, NIP-57 payment intents and provider-authorized receipts.
//! Hosts perform HTTP/signing; these decisions have explicit time and no I/O.
mod discovery;
mod endpoint;
mod jobs;
mod nutzaps;
mod provider;
mod quote;
mod read_state;
mod receipt;
mod receipt_cache;
mod receipt_fit;
mod receipt_list;
mod request;
mod sender;
mod state;
mod targets;
pub(crate) mod url;
pub use discovery::{Discovery, Providers, Work};
pub(crate) use endpoint::address_endpoint;
pub use endpoint::{Binding, binding};
pub use jobs::{
    Coverage, InvoiceBatch, InvoiceWork, Jobs, Owner, QueryReply, QuoteInput, ReceiptInput,
    ReceiptView,
};
use lava89_nips::address::Coordinate;
pub(crate) use provider::pay_document;
pub use provider::{Provider, provider};
pub use quote::{InvoiceInput, Quote, QuoteRecipient, invoice_plan, quote};
pub use read_state::{ReadSnapshot, ReadState};
pub use receipt::{IdentityProof, TrustedReceipt, receipt};
pub use receipt_cache::{Evidence, MAX_HISTORICAL_IDENTITIES, Receipts, Shown, Total};
pub use receipt_list::{ReceiptCursor, ReceiptPage, ReceiptRow, Verification};
pub use request::{IntentState, InvoiceIntent, PreparedRequest, SuccessAction, invoice, prepare};
pub use sender::Sender;
use serde::{Deserialize, Serialize};
pub use state::{Effects, State};
pub use targets::{Recipient, TargetPlan, allocations, target};

/// Largest exact integer carried by the existing JavaScript protocol.
pub const MAX_MSAT: u64 = (1 << 53) - 1;
/// Every request, quote and authenticated split has a finite recipient bound.
pub const MAX_RECIPIENTS: usize = 32;
pub const PROVIDER_TTL: u64 = 10 * 60;
pub const FAILURE_TTL: u64 = 60;
pub const MAX_RESPONSE_BYTES: usize = 64 * 1024;
/// A relay message may hold 1 MiB, so an event such as a long article can be larger than a server's answer.
const MAX_EVENT_BYTES: usize = 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(tag = "k", rename_all = "lowercase")]
pub enum Target {
    Event {
        id: String,
    },
    Profile {
        pubkey: String,
    },
    /// An addressable event named by its address alone (a live stream, an article).
    Address {
        address: String,
    },
}
impl Target {
    /// What a receipt's own tags claim: the event, else the address, else the person.
    pub fn claimed(raw: &lava89_protocol::NostrEvent) -> Option<Self> {
        let unique = |name| lava89_nips::event::unique(&raw.tags, name).ok().flatten();
        let id = |name| unique(name).filter(|id| lava89_protocol::is_event_id(id));
        id("e")
            .map(|id| Self::Event { id: id.into() })
            .or_else(|| {
                let address = Coordinate::parse(unique("a")?).ok()?.to_string();
                Some(Self::Address { address })
            })
            .or_else(|| id("p").map(|key| Self::Profile { pubkey: key.into() }))
    }
    /// The zapped event's id, or its address while no revision is here. None for a person.
    pub fn reference(&self, store: &crate::store::Store) -> Option<String> {
        match self {
            Self::Event { id } => Some(id.clone()),
            Self::Address { address } => Some(addressed(store, address).unwrap_or(address.clone())),
            Self::Profile { .. } => None,
        }
    }
    /// Whether what the zap was for can be read here, so its split can be checked.
    pub fn held(&self, store: &crate::store::Store) -> bool {
        match self {
            Self::Event { id } => store.lease(id).is_some(),
            Self::Address { address } => addressed(store, address).is_some(),
            Self::Profile { .. } => true,
        }
    }
    /// The revision an address stands for here; an event or a person has none.
    fn revision(&self, store: &crate::store::Store) -> Option<String> {
        match self {
            Self::Address { address } => addressed(store, address),
            _ => None,
        }
    }
}
fn addressed(store: &crate::store::Store, address: &str) -> Option<String> {
    let event = store.addressed_lease(&Coordinate::parse(address).ok()?)?;
    Some(event.id_hex())
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Failure {
    NotFound,
    Unsupported,
    Rejected,
    TooLarge,
    Network,
    Offline,
    NoAddress,
    AmountRefused,
    BadInvoice,
    InvoiceRefused,
    Untrusted,
    Stale,
    Expired,
    Cancelled,
    SignerMissing,
    SignerRefused,
    SignerTimeout,
}
pub type Result<T> = std::result::Result<T, Failure>;
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Loading,
    Ready,
    Failed,
    Unsupported,
}
impl Failure {
    pub fn phase(self) -> Phase {
        if matches!(self, Self::Unsupported | Self::NoAddress) {
            Phase::Unsupported
        } else {
            Phase::Failed
        }
    }
}

fn public_author(store: &crate::store::Store, pubkey: &str) -> serde_json::Value {
    super::wire::note::author(&super::rows::author(store, pubkey))
}

fn event(raw: &lava89_protocol::NostrEvent) -> Result<lava89_nips::event::Event> {
    let json = serde_json::to_string(raw).map_err(|_| Failure::Rejected)?;
    lava89_nips::event::Event::parse(&json, MAX_EVENT_BYTES).map_err(|error| {
        if error == lava89_nips::Error::Size {
            Failure::TooLarge
        } else {
            Failure::Rejected
        }
    })
}

/// Core policy uses seconds; every display timestamp crosses the wire in milliseconds.
fn millis<S: serde::Serializer>(
    seconds: &u64,
    serializer: S,
) -> std::result::Result<S::Ok, S::Error> {
    let millis = seconds
        .checked_mul(1000)
        .filter(|n| *n <= MAX_MSAT)
        .ok_or_else(|| serde::ser::Error::custom("timestamp-out-of-range"))?;
    serializer.serialize_u64(millis)
}
