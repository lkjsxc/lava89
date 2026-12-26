//! Device accounts share a reservation for identity and notification storage. Serialized secrets are only for private storage.
#[path = "accounts_authority.rs"]
mod authority;
#[path = "accounts_budget.rs"]
mod budget;
pub(crate) use budget::{DEVICE_SLOTS, TIE_IDS};
#[path = "accounts_crypto.rs"]
mod crypto;
#[path = "accounts_pairing.rs"]
pub mod pairing;
use lava89_protocol as p;
use serde::{Deserialize, Serialize};
#[path = "accounts_add.rs"]
mod add;
#[path = "accounts_secret.rs"]
pub mod secret;
#[path = "accounts_vault.rs"]
mod vault;
#[path = "accounts_wallet.rs"]
pub mod wallet;
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Accounts {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pairing: Option<pairing::Pairing>,
    #[serde(default)]
    pub seen: std::collections::BTreeMap<String, u64>,
    // TIE_IDS equal-timestamp event IDs reserved per admitted identity.
    #[serde(default)]
    pub notification_ties: std::collections::BTreeMap<String, std::collections::BTreeSet<String>>,
    #[serde(default)]
    pub notification_zaps: std::collections::BTreeMap<String, super::zaps::ReadState>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub wallets: std::collections::BTreeMap<String, wallet::WalletRecord>,
    pub entries: Vec<Account>,
    pub active: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Account {
    #[serde(skip)]
    authority: u64,
    pub pubkey: String,
    pub signer: String,
    #[serde(default)]
    pub relay_hints: Vec<String>,
    secret: Option<secret::SecretText>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    encrypted_key: Option<String>,
    #[serde(skip)]
    unlocked_key: Option<lava89_nips::keys::SecretKey>,
    #[serde(default)]
    remote: Option<p::remote::Remote>,
}
impl Accounts {
    /// Only the explicit account.key request may call this export.
    pub fn backup_key(&self, pubkey: &str) -> Result<String, &'static str> {
        let a = self
            .entries
            .iter()
            .find(|a| a.pubkey == pubkey)
            .ok_or("not-found")?;
        if a.signer != "local" {
            return Err("unsupported");
        }
        let key = a.local_key()?;
        let hex = zeroize::Zeroizing::new(lava89_nips::hex(key.as_bytes()));
        lava89_protocol::encode_nsec(&hex).map_err(|_| "internal")
    }
    pub fn private_entries(&self, event: &p::NostrEvent) -> Option<Vec<Vec<String>>> {
        let a = self.entries.iter().find(|a| a.pubkey == event.pubkey)?;
        let owner = a.local_key().ok()?;
        let event = serde_json::from_str(&serde_json::to_string(event).ok()?).ok()?;
        lava89_nips::list_crypto::decrypt(&event, &owner).ok()
    }
    pub fn remote(&self, pubkey: &str) -> Option<p::remote::Remote> {
        self.entries
            .iter()
            .find(|a| a.pubkey == pubkey)?
            .remote
            .clone()
    }
    pub fn use_account(&mut self, key: &str) -> Result<(), &'static str> {
        if !self.entries.iter().any(|a| a.pubkey == key) {
            return Err("not-found");
        }
        self.active = Some(key.into());
        Ok(())
    }
    pub fn remove(&mut self, key: &str) -> Result<(), &'static str> {
        if !self.entries.iter().any(|a| a.pubkey == key) {
            return Err("not-found");
        }
        self.seen.remove(key);
        self.notification_ties.remove(key);
        self.notification_zaps.remove(key);
        let prefix = format!("channel:{key}:");
        self.seen.retain(|k, _| !k.starts_with(&prefix));
        self.entries.retain(|a| a.pubkey != key);
        self.wallets.remove(key);
        if self.active.as_deref() == Some(key) {
            self.active = self.entries.first().map(|a| a.pubkey.clone());
        }
        Ok(())
    }
    /// A read mark saved ahead of the clock would hide everything that arrives before its date.
    /// Read events dated at the old mark stay read by their remembered IDs.
    pub fn bound_seen(&mut self, now: u64) {
        for at in self.seen.values_mut() {
            *at = (*at).min(now);
        }
    }
    pub fn require_signer(&self, pubkey: &str) -> Result<(), &'static str> {
        let account = self
            .entries
            .iter()
            .find(|a| a.pubkey == pubkey)
            .ok_or("signed-out")?;
        match account.signer.as_str() {
            "none" => Err("read-only"),
            "local" if account.locked() => Err("signer-missing"),
            "local" | "extension" | "remote" => Ok(()),
            _ => Err("unsupported"),
        }
    }
    pub fn sign(
        &self,
        event: &p::UnsignedNostrEvent,
    ) -> Result<Option<p::NostrEvent>, &'static str> {
        let account = self
            .entries
            .iter()
            .find(|a| a.pubkey == event.pubkey)
            .ok_or("signed-out")?;
        match account.signer.as_str() {
            "local" => {
                let key = account.local_key()?;
                let id = p::compute_event_id(event).map_err(|_| "internal")?;
                let hash = lava89_nips::unhex::<32>(&id).map_err(|_| "internal")?;
                let sig = key.sign(&hash, &[0; 32]).map_err(|_| "internal")?;
                Ok(Some(p::NostrEvent {
                    id,
                    sig: lava89_nips::hex(&sig),
                    pubkey: event.pubkey.clone(),
                    created_at: event.created_at,
                    kind: event.kind,
                    tags: event.tags.clone(),
                    content: event.content.clone(),
                }))
            }
            "extension" => Ok(None),
            "none" => Err("read-only"),
            _ => Err("unsupported"),
        }
    }
}

impl super::Engine {
    /// Only the active account with an available signer can receive editable profile fields.
    pub fn set_profile_account(&mut self, accounts: &Accounts) {
        self.writable_profile_account = accounts
            .active
            .as_ref()
            .filter(|key| accounts.require_signer(key).is_ok())
            .cloned();
    }
}
