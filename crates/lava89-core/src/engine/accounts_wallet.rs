//! Wallet settings hold a device-sealed URI. Account removal drops its envelope.
use super::Accounts;
use lava89_nips::nwc::Capabilities;
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
pub struct WalletRecord {
    pub nonce: [u8; 12],
    pub ciphertext: Vec<u8>,
    pub name: String,
    pub relay_index: usize,
    pub capabilities: Capabilities,
}
impl Accounts {
    pub fn set_wallet(
        &mut self,
        account: &str,
        record: Option<WalletRecord>,
    ) -> Result<(), &'static str> {
        if self.active.as_deref() != Some(account) {
            return Err("signer-missing");
        }
        if let Some(record) = record {
            self.require_signer(account)?;
            if self.wallets.contains_key(account) {
                return Err("rejected");
            }
            self.wallets.insert(account.into(), record);
        } else {
            self.wallets.remove(account);
        }
        Ok(())
    }
}
