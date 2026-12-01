//! NIP-47 wallet connection, capability negotiation and authenticated RPC.
use crate::{
    Error, Result,
    event::{Event, UnsignedEvent, unique},
    keys::SecretKey,
    unhex,
};
use serde::{Deserialize, Serialize};
#[path = "nwc_rpc.rs"]
mod rpc;

/// Unpublished wallet service advertisement.
pub const INFO: u16 = 13194;
/// Encrypted client command.
pub const REQUEST: u16 = 23194;
/// Encrypted service result.
pub const RESPONSE: u16 = 23195;
/// Maximum connection URI and signed response sizes.
pub const MAX_URI: usize = 4096;
/// Maximum signed event bytes on the wallet's dedicated relay.
pub const MAX_EVENT: usize = 24 * 1024;

/// Selected encryption scheme, ordered by preference in capability negotiation.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Scheme {
    /// NIP-44 v2.
    Nip44V2,
    /// Legacy wallet relay compatibility.
    Nip04,
}
impl Scheme {
    fn code(self) -> &'static str {
        match self {
            Self::Nip44V2 => "nip44_v2",
            Self::Nip04 => "nip04",
        }
    }
}

/// The URI's parsed wallet and device keys. Secret keys are redacted and zeroized.
#[derive(Clone)]
pub struct Connection {
    /// Wallet service x-only public key.
    pub peer: String,
    /// Ordered, distinct wallet relay URLs.
    pub relays: Vec<String>,
    secret: SecretKey,
}
/// Methods used for zapping and Settings, as advertised by the verified wallet.
#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct Capabilities {
    /// Negotiated wallet encryption.
    pub scheme: Scheme,
    /// Wallet permits a connection-name lookup.
    pub info: bool,
    /// Wallet permits a balance lookup.
    pub balance: bool,
}
/// A supported wallet method and its expected response.
#[derive(Clone)]
pub enum Method {
    /// Read the wallet's name.
    Info,
    /// Read the wallet's balance in millisatoshis.
    Balance,
    /// Pay a checked invoice and verify the returned Lightning preimage.
    Pay {
        /// The exact Worker-issued BOLT11.
        invoice: String,
        /// The expected SHA-256 of a valid preimage.
        hash: [u8; 32],
    },
}
impl Method {
    fn code(&self) -> &'static str {
        match self {
            Self::Info => "get_info",
            Self::Balance => "get_balance",
            Self::Pay { .. } => "pay_invoice",
        }
    }
}
/// A verified wallet reply. No response text or preimage needs to leave the Worker.
pub enum Reply {
    /// The wallet reported payment with a matching preimage.
    Paid,
    /// The confirmed balance in millisatoshis.
    Balance(u64),
    /// Service-provided display name.
    Name(Option<String>),
    /// The service explicitly refused to perform the requested operation.
    Refused,
}

impl Connection {
    /// Parse a bounded URI, reject ambiguous fields and normalize relay addresses.
    pub fn parse(text: &str) -> Result<Self> {
        if text.len() > MAX_URI {
            return Err(Error::Size);
        }
        let url = url::Url::parse(text.trim()).map_err(|_| Error::Invalid)?;
        if url.scheme() != "nostr+walletconnect"
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
            || !matches!(url.path(), "" | "/")
            || url.fragment().is_some()
        {
            return Err(Error::Invalid);
        }
        let peer = url.host_str().ok_or(Error::Key)?.to_ascii_lowercase();
        crate::lnurl::public_key(&peer)?;
        let mut secret = None;
        let mut relays = Vec::new();
        for (name, value) in url.query_pairs() {
            match name.as_ref() {
                "secret" if secret.is_none() => {
                    secret = Some(SecretKey::from_bytes(unhex::<32>(&value)?)?);
                }
                "secret" => return Err(Error::Invalid),
                "relay" => {
                    let address = crate::relay::relay_url(&value)?;
                    let parsed = url::Url::parse(&address).map_err(|_| Error::Invalid)?;
                    if address.len() > 512
                        || (parsed.scheme() == "ws"
                            && !matches!(
                                parsed.host_str(),
                                Some("127.0.0.1" | "localhost" | "[::1]")
                            ))
                    {
                        return Err(Error::Invalid);
                    }
                    if !relays.contains(&address) {
                        relays.push(address);
                    }
                }
                _ => {}
            }
        }
        if !(1..=4).contains(&relays.len()) {
            return Err(Error::Invalid);
        }
        Ok(Self {
            peer,
            relays,
            secret: secret.ok_or(Error::Invalid)?,
        })
    }

    /// The selected relay hostname, suitable for a wallet without a known alias.
    pub fn relay_name(&self, index: usize) -> Option<String> {
        let url = url::Url::parse(self.relays.get(index)?).ok()?;
        self.public_name(url.host_str()?)
    }

    fn public_name(&self, raw: &str) -> Option<String> {
        let name: String = raw.chars().filter(|c| !c.is_control()).take(80).collect();
        let lowered = name.to_ascii_lowercase();
        (!lowered.contains("nostr+walletconnect:")
            && !lowered.contains(&crate::hex(self.secret.as_bytes())))
        .then_some(name)
    }

    /// The connection's ephemeral authorized client identity.
    pub fn client(&self) -> String {
        self.secret.public_key()
    }

    /// Negotiate NIP-44 when offered. Missing scheme tags identify a legacy service.
    pub fn capabilities(&self, event: &Event, now: u64) -> Result<Capabilities> {
        if event.data.pubkey != self.peer
            || event.data.kind != INFO
            || event.data.created_at > now.saturating_add(60)
            || event.data.content.len() > 1024
        {
            return Err(Error::Identity);
        }
        event.verify()?;
        let encryption = unique(&event.data.tags, "encryption")?.unwrap_or("nip04");
        let offers = |code| encryption.split_whitespace().any(|item| item == code);
        let scheme = if offers(Scheme::Nip44V2.code()) {
            Scheme::Nip44V2
        } else if offers(Scheme::Nip04.code()) {
            Scheme::Nip04
        } else {
            return Err(Error::Version);
        };
        let methods = |name| {
            event
                .data
                .content
                .split_whitespace()
                .any(|item| item == name)
        };
        if !methods("pay_invoice") {
            return Err(Error::Invalid);
        }
        Ok(Capabilities {
            scheme,
            info: methods("get_info"),
            balance: methods("get_balance"),
        })
    }
}
