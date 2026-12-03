//! Create or replace the signer stored for a device account.
use super::{Account, Accounts, p, secret};
use crate::engine::settings::strict_relay;

impl Accounts {
    pub fn add(&mut self, how: &str, key: Option<&str>) -> Result<(), &'static str> {
        self.add_with_replacement(how, key, false)
    }
    pub fn has_local_key(&self, pubkey: &str) -> bool {
        self.entries
            .iter()
            .any(|entry| entry.pubkey == pubkey && entry.signer == "local")
    }
    pub fn add_with_replacement(
        &mut self,
        how: &str,
        key: Option<&str>,
        replace: bool,
    ) -> Result<(), &'static str> {
        let (pubkey, signer, secret) = match how {
            "create" => {
                let secret = p::generate_secret_key();
                (
                    p::public_key_from_secret(&secret).map_err(|_| "internal")?,
                    "local",
                    Some(p::bytes_to_hex(secret.as_bytes())),
                )
            }
            "extension" => {
                let key = key.filter(|s| p::is_pubkey(s)).ok_or("signer-missing")?;
                (key.to_owned(), "extension", None)
            }
            "key" => match key.and_then(p::decode_nip19) {
                Some(p::NostrEntity::Nsec(secret)) => (
                    p::public_key_from_secret_hex(&secret).map_err(|_| "rejected")?,
                    "local",
                    Some(secret),
                ),
                Some(p::NostrEntity::Npub(key)) => (key, "none", None),
                Some(p::NostrEntity::Nprofile(profile)) => (profile.pubkey, "none", None),
                _ => return Err("rejected"),
            },
            _ => return Err("unsupported"),
        };
        let relay_hints = match key.and_then(p::decode_nip19) {
            Some(p::NostrEntity::Nprofile(profile)) => profile
                .relays
                .into_iter()
                .flatten()
                .filter_map(|u| strict_relay(&u))
                .take(8)
                .collect(),
            _ => vec![],
        };
        let secret = secret.map(secret::SecretText::new);
        if signer == "extension" && self.has_local_key(&pubkey) && !replace {
            return Err("account-replacement");
        }
        if !self.entries.iter().any(|a| a.pubkey == pubkey) && self.entries.len() >= 32 {
            return Err("too-large");
        }
        if let Some(old) = self.entries.iter_mut().find(|a| a.pubkey == pubkey) {
            if signer != "none" {
                old.renew_authority()?;
                old.signer = signer.into();
                old.secret = secret;
                old.remote = None;
                old.encrypted_key = None;
                old.unlocked_key = None;
            }
            if !relay_hints.is_empty() {
                old.relay_hints = relay_hints;
            }
        } else {
            self.entries.push(Account {
                authority: 0,
                pubkey: pubkey.clone(),
                signer: signer.into(),
                secret,
                relay_hints,
                remote: None,
                encrypted_key: None,
                unlocked_key: None,
            });
        }
        self.active = Some(pubkey);
        Ok(())
    }
    pub fn add_remote(
        &mut self,
        pubkey: String,
        session: p::remote::Remote,
    ) -> Result<(), &'static str> {
        self.add_remote_with_replacement(pubkey, session, false)
    }
    pub fn add_remote_with_replacement(
        &mut self,
        pubkey: String,
        session: p::remote::Remote,
        replace: bool,
    ) -> Result<(), &'static str> {
        if !p::is_pubkey(&pubkey) {
            return Err("rejected");
        }
        if self.has_local_key(&pubkey) && !replace {
            return Err("account-replacement");
        }
        if self.entries.len() >= 32 && !self.entries.iter().any(|a| a.pubkey == pubkey) {
            return Err("too-large");
        }
        let authority = self
            .entries
            .iter()
            .find(|a| a.pubkey == pubkey)
            .map_or(Ok(0), |a| a.authority.checked_add(1).ok_or("internal"))?;
        self.entries.retain(|a| a.pubkey != pubkey);
        self.entries.push(Account {
            authority,
            pubkey: pubkey.clone(),
            signer: "remote".into(),
            secret: None,
            relay_hints: vec![],
            remote: Some(session),
            encrypted_key: None,
            unlocked_key: None,
        });
        self.active = Some(pubkey);
        Ok(())
    }
}
