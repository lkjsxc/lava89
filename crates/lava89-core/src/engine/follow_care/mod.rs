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
    follow_recovery::{Candidate, Rejection, Stamp},
};
use std::collections::{BTreeMap, HashSet};

mod fence;
mod ingress;
mod lifetime;
mod projection;
mod recovery;
mod scope;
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
    scope: Option<Scope>,
}

// One control envelope per attached owner, including after completion. No
// members, muted keys or running jobs survive in this lease: only the compared
// base, the verified relay copies' stamps (at most forty) and the asked relays
// outside the settings, whose copies must go if one turns out to be private.
struct Scope {
    policy: Option<[u8; 32]>,
    control: State,
    base: Option<Stamp>,
    outside: Vec<String>,
    fences: Vec<Stamp>,
}

impl Port {
    fn revoke(&mut self) {
        if let Some(scope) = &mut self.scope {
            scope.policy = None;
        }
    }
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
    cache_rejected: bool,
    // Fixed on admission, at most twenty. No event bodies or Store pins.
    attempts: Vec<Attempt>,
}

#[derive(PartialEq)]
enum Dispatch {
    Waiting,
    Reserved,
    Sent,
}

struct Attempt {
    relay: String,
    outside: bool,
    // Not open when the press came: its one connection attempt is still running.
    dialing: bool,
    wire: String,
    dispatch: Dispatch,
    ended: bool,
    reported: Option<Status>,
    issue: Option<Reason>,
    rows: u8,
    // At most two deliveries. Sequence uniquely identifies an exact signed
    // payload in the common verification queue, even after EOSE closes the wire.
    pending: Vec<(u64, u64)>,
    verified: u16,
    // The display winner only; write safety never trusts it alone.
    best: Option<(Candidate, u64)>,
    // Every distinct verified, then-allowed revision this relay sent (at most
    // two, like rows). A tie or a newer copy beside the winner still fences.
    seen: Vec<Stamp>,
}

impl Attempt {
    fn open(&self) -> bool {
        self.dispatch != Dispatch::Waiting && !self.ended
    }

    fn receiving(&self) -> bool {
        self.dispatch == Dispatch::Sent && !self.ended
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
        } else if self.dispatch == Dispatch::Sent {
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

    /// A relay this press still needs. One that answered stays until the whole press
    /// ends: a relay already let go counts as withdrawn, and takes its copy with it.
    pub(super) fn waits_on(&self, relay: &str) -> bool {
        self.attempts
            .iter()
            .any(|a| a.relay == relay && (!a.ended || a.issue.is_none()))
    }

    /// Ends the open read on a relay and names its wire, for the network to close.
    pub(super) fn interrupt(&mut self, relay: &str, reason: Reason) -> Option<String> {
        let mut open = self.attempts.iter_mut();
        let a = open.find(|a| a.relay == relay && a.open())?;
        a.ended = true;
        a.issue.get_or_insert(reason);
        Some(a.wire.clone())
    }

    fn deadline(&self) -> u64 {
        self.owner.as_of.saturating_add(15_000)
    }

    /// A relay that has not opened by now does not hold up the answer.
    fn dial_deadline(&self) -> u64 {
        self.owner.as_of.saturating_add(6_000)
    }

    fn wake_at(&self) -> u64 {
        if self.attempts.iter().any(|a| a.dialing && !a.ended) {
            self.dial_deadline()
        } else {
            self.deadline()
        }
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
