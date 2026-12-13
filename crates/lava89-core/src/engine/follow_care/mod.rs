//! A single short-lived probe shares physical read slots and verification.
//! Cache observations complete synchronously, including during another port's probe.
use super::{
    Engine,
    accounts::Accounts,
    network::Network,
    wire::{Output, follow_care::*},
};
use crate::store::{
    Store,
    compact::{Id, encode_id},
    follow_recovery::{Candidate, Rejection},
};
use std::collections::{BTreeMap, HashSet};

mod ingress;
mod lifetime;
mod projection;
mod recovery;
#[cfg(test)]
#[path = "recovery_test.rs"]
mod tests;

#[derive(Default)]
pub(super) struct Book {
    generation: u64,
    epoch: u64,
    account: Option<(String, u64)>,
    blocked: bool,
    stopped: bool,
    // One last admission per attached port (at most 32), removed on detach.
    ports: BTreeMap<u64, Port>,
    last_probe: Option<u64>,
}

#[derive(Default)]
struct Port {
    hidden: bool,
    save_data: bool,
    last: Option<(String, u64)>,
}

struct Owner {
    client: u64,
    req: String,
    generation: u64,
    epoch: u64,
    as_of: u64,
    sequence: u32,
    bytes: usize,
    progress: Progress,
}

pub(super) struct Probe {
    owner: Owner,
    account: String,
    authority: u64,
    policy: [u8; 32],
    cache_rejected: bool,
    // Fixed on admission, at most six. No event bodies or Store pins.
    attempts: Vec<Attempt>,
}

struct Attempt {
    relay: String,
    wire: String,
    sent: bool,
    ended: bool,
    reported: Option<Status>,
    issue: Option<Reason>,
    rows: u8,
    // At most two deliveries. Sequence uniquely identifies an exact signed
    // payload in the common verification queue, even after EOSE closes the wire.
    pending: Vec<(u64, u64)>,
    verified: u16,
    best: Option<(Candidate, u64)>,
}

impl Attempt {
    fn open(&self) -> bool {
        self.sent && !self.ended
    }

    fn settled(&self) -> bool {
        self.ended && self.pending.is_empty()
    }

    fn status(&self) -> Status {
        if self.settled() {
            if let Some(reason) = self.issue {
                Status::Partial { reason }
            } else if self.best.is_some() {
                Status::EoseVerified
            } else {
                Status::EoseNoMatching
            }
        } else if !self.pending.is_empty() {
            Status::Verifying
        } else if self.sent {
            Status::Sent
        } else {
            Status::Queued
        }
    }
}

impl Probe {
    pub(super) fn wires(&self) -> impl Iterator<Item = &str> {
        self.attempts
            .iter()
            .filter(|a| a.open())
            .map(|a| a.relay.as_str())
    }

    fn deadline(&self) -> u64 {
        self.owner.as_of.saturating_add(15_000)
    }
}

impl From<Rejection> for Reason {
    fn from(value: Rejection) -> Self {
        match value {
            Rejection::DeletedOrExpired => Self::DeletedOrExpired,
            Rejection::Malformed => Self::Malformed,
            Rejection::Oversize => Self::Oversize,
        }
    }
}
