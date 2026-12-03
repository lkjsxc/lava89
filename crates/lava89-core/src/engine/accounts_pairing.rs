//! One persisted pairing per device. The same account CAS commits the pairing
//! and the resulting remote account; no independent secret store can resurrect it.
use super::Accounts;
use lava89_protocol::remote::{Remote, pairing::Pending};
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
pub enum Pairing {
    Pending(Box<Pending>),
    Expired,
}
impl Accounts {
    pub fn pending_pairing(&self) -> Option<&Pending> {
        match &self.pairing {
            Some(Pairing::Pending(pending)) => Some(pending),
            _ => None,
        }
    }
    pub fn begin_pairing(&mut self, at: u64, relays: Vec<String>) -> Result<(), &'static str> {
        if self.pending_pairing().is_some_and(|p| p.live(at)) {
            return Ok(());
        }
        self.pairing = Some(Pairing::Pending(Box::new(
            Pending::new(at, relays).ok_or("internal")?,
        )));
        Ok(())
    }
    pub fn expire_pairing(&mut self, at: u64) {
        if self.pending_pairing().is_some_and(|p| !p.live(at)) {
            self.pairing = Some(Pairing::Expired);
        }
    }
    pub fn accept_pairing(&mut self, at: u64, remote: Remote) -> Result<(), &'static str> {
        match &mut self.pairing {
            Some(Pairing::Pending(p)) if p.live(at) => {
                if p.bind(remote) {
                    Ok(())
                } else {
                    Err("cancelled")
                }
            }
            _ => Err("cancelled"),
        }
    }
    pub fn finish_pairing(
        &mut self,
        at: u64,
        account: String,
        remote: Remote,
    ) -> Result<(), &'static str> {
        self.finish_pairing_with_replacement(at, account, remote, false)
    }
    pub fn finish_pairing_with_replacement(
        &mut self,
        at: u64,
        account: String,
        remote: Remote,
        replace: bool,
    ) -> Result<(), &'static str> {
        if !self.pending_pairing().is_some_and(|p| {
            p.live(at)
                && remote.client().as_deref() == Some(p.client())
                && p.connected().is_some_and(|bound| bound.peer == remote.peer)
        }) {
            return Err("cancelled");
        }
        self.add_remote_with_replacement(account, remote, replace)?;
        self.pairing = None;
        Ok(())
    }
}

/// The URI contains only the public device key and short-lived pairing token.
#[derive(Serialize)]
pub struct View {
    pub phase: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uri: Option<super::secret::SecretText>,
    #[serde(rename = "expiresAt", skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<u64>,
}
