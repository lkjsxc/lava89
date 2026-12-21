//! Device identity budget. The reservation protects room for later Seen writes.
//! Wallets, payment history and channel cursors have separate bounds.
use super::{Account, Accounts};
use std::io::{self, Write};

pub(crate) const TIE_IDS: usize = 6000;
const DEVICE_BYTES: usize = 16 * 1024 * 1024;
// A quoted 64-hex event ID and separator per tie, plus the account key and array.
const TIE_BYTES: usize = TIE_IDS * (64 + 3) + 64 + 6;
/// A defensive upper bound for projections that only receive public IDs.
pub(crate) const DEVICE_SLOTS: usize = DEVICE_BYTES / TIE_BYTES;

// Count the actual private JSON representation without buffering another copy.
struct Remaining(usize);
impl Write for Remaining {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0 = self
            .0
            .checked_sub(bytes.len())
            .ok_or(io::ErrorKind::FileTooLarge)?;
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn fits<'a>(entries: impl Iterator<Item = &'a Account>) -> bool {
    let mut left = Remaining(DEVICE_BYTES);
    for entry in entries {
        let Some(rest) = left.0.checked_sub(TIE_BYTES) else {
            return false;
        };
        left.0 = rest;
        if serde_json::to_writer(&mut left, entry).is_err() {
            return false;
        }
    }
    true
}

impl Accounts {
    pub(crate) fn within_budget(&self) -> bool {
        fits(self.entries.iter())
    }

    /// Validate the complete proposed device before changing signer authority or focus.
    pub(super) fn admit(&mut self, entry: Account) -> Result<(), &'static str> {
        let kept = self.entries.iter().filter(|old| old.pubkey != entry.pubkey);
        if !fits(kept.chain(std::iter::once(&entry))) {
            return Err("too-large");
        }
        self.active = Some(entry.pubkey.clone());
        // Reconnecting a remote signer historically moves it to the end.
        if entry.remote.is_some() {
            self.entries.retain(|old| old.pubkey != entry.pubkey);
        }
        if let Some(old) = self
            .entries
            .iter_mut()
            .find(|old| old.pubkey == entry.pubkey)
        {
            *old = entry;
        } else {
            self.entries.push(entry);
        }
        Ok(())
    }
}
