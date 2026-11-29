//! Client-initiated NIP-46. The connect response is unsolicited: its secret,
//! authenticated sender, destination and signature bind the new remote session.
use super::Remote;
use crate::{self as p, NostrEvent};
use lkjstr_nips::nip44;
use serde::{Deserialize, Serialize};

pub const LIFETIME_MS: u64 = 300_000;
pub const RELAYS: &[&str] = &[
    "wss://relay.nsec.app/",
    "wss://relay.damus.io/",
    "wss://nos.lol/",
];
// The account signs notes, lists, channels, DM seals, zaps, relay and upload
// authentication. The outer gift-wrap key stays local; NIP-04 is read-only.
pub const PERMS: &str = concat!(
    "sign_event:0,sign_event:1,sign_event:3,sign_event:5,sign_event:6,sign_event:7,",
    "sign_event:13,sign_event:16,sign_event:40,sign_event:41,sign_event:42,",
    "sign_event:9734,sign_event:10000,sign_event:10001,sign_event:10002,",
    "sign_event:10003,sign_event:10005,sign_event:10050,sign_event:10063,",
    "sign_event:22242,sign_event:24242,sign_event:27235,sign_event:30023,sign_event:30024,",
    "nip44_encrypt,nip44_decrypt,nip04_decrypt"
);

#[derive(Clone, Serialize, Deserialize)]
pub struct Pending {
    remote: Remote,
    client: String,
    token: String,
    pub created_at: u64,
}
impl Pending {
    pub fn new(at: u64, relays: Vec<String>) -> Option<Self> {
        if relays.is_empty() || relays.len() > 3 {
            return None;
        }
        let relays = relays
            .iter()
            .map(|r| p::normalize_relay_url(r))
            .collect::<Option<Vec<_>>>()?;
        let secret = p::generate_secret_key();
        Some(Self {
            client: p::public_key_from_secret(&secret).ok()?,
            remote: Remote {
                peer: String::new(),
                relays,
                client_secret: p::bytes_to_hex(secret.as_bytes()),
            },
            token: p::bytes_to_hex(&p::generate_secret_key().as_bytes()[..16]),
            created_at: at,
        })
    }
    pub fn client(&self) -> &str {
        &self.client
    }
    pub fn expires_at(&self) -> u64 {
        self.created_at.saturating_add(LIFETIME_MS)
    }
    pub fn live(&self, at: u64) -> bool {
        self.created_at <= at && at < self.expires_at()
    }
    pub fn relays(&self) -> &[String] {
        &self.remote.relays
    }
    /// A valid connect reply binds the signer before any further RPC. A reload
    /// during get_public_key can resume from this peer even on ephemeral relays.
    pub fn bind(&mut self, remote: Remote) -> bool {
        if self.bound()
            || remote.client().as_deref() != Some(self.client())
            || remote.relays != self.remote.relays
            || !p::is_pubkey(&remote.peer)
        {
            return false;
        }
        self.remote = remote;
        self.token.clear();
        true
    }
    pub fn bound(&self) -> bool {
        p::is_pubkey(&self.remote.peer)
    }
    pub fn connected(&self) -> Option<Remote> {
        self.bound().then(|| self.remote.clone())
    }
    pub fn uri(&self) -> Option<String> {
        if self.token.is_empty() {
            return None;
        }
        let mut uri = url::Url::parse(&format!("nostrconnect://{}", self.client())).ok()?;
        {
            let mut query = uri.query_pairs_mut();
            for relay in self.relays() {
                query.append_pair("relay", relay);
            }
            query
                .append_pair("secret", &self.token)
                .append_pair("name", "lkjstr")
                .append_pair("url", "https://lkjstr.lkjsxc.com/")
                .append_pair("image", "https://lkjstr.lkjsxc.com/icon-192.png")
                .append_pair("perms", PERMS);
        }
        Some(uri.into())
    }
    pub fn accept(&self, event: &NostrEvent, at: u64) -> Option<Remote> {
        if self.token.is_empty()
            || !self.live(at)
            || event.kind != 24133
            || event.created_at < self.created_at.saturating_sub(60_000) / 1000
            || event.created_at > at.saturating_add(60_000) / 1000
            || !p::tags::tag_values(event, "p")
                .iter()
                .any(|p| p == self.client())
            || !matches!(p::verify_event(event), p::VerificationResult::Ok(_))
        {
            return None;
        }
        let mut remote = self.remote.clone();
        remote.peer = event.pubkey.clone();
        let key = nip44::conversation_key(
            &remote.secret()?,
            &p::hex_to_bytes(&remote.peer).ok()?.try_into().ok()?,
        )
        .ok()?;
        let plain = nip44::decrypt(&event.content, &key).ok()?;
        let response: serde_json::Value = serde_json::from_str(&plain).ok()?;
        if response["id"].as_str().is_none_or(str::is_empty)
            || !response["error"].is_null()
            || response["result"].as_str() != Some(self.token.as_str())
        {
            return None;
        }
        Some(remote)
    }
}
