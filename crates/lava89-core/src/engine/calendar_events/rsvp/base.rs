//! What the reader's own answer is built on and checked against: the latest
//! valid answer and the revision at its own `d`.
use super::{KIND, identifier, mine, valid};
use crate::store::{Event, Store};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrEvent, compare_events_desc};

/// What the store holds at the reader's own `d` for `address`: valid or not,
/// and whatever address it names.
pub fn head(store: &Store, account: &str, address: &str) -> Option<Event> {
    let coordinate = Coordinate {
        kind: KIND as u16,
        pubkey: account.to_owned(),
        identifier: identifier(address),
    };
    store.addressed(&coordinate)
}
/// What a new answer by one account to one address is built on: its latest
/// valid answer and the revision at its own `d`. A new answer must sort before
/// both, and both must be unchanged when it is signed.
pub struct Base {
    pub mine: Option<Event>,
    pub head: Option<Event>,
}
impl Base {
    pub fn read(store: &Store, account: &str, address: &str) -> Self {
        Self {
            mine: mine(store, account, address).map(|(e, _)| e),
            head: head(store, account, address),
        }
    }
    /// The two revisions' ids, carried from preparation to signature.
    pub fn key(&self) -> String {
        let id = |e: &Option<Event>| e.as_ref().map_or("", |e| e.id.as_str()).to_owned();
        format!("{}/{}", id(&self.mine), id(&self.head))
    }
    /// The earliest `created_at` that follows both revisions.
    pub(super) fn floor(&self) -> Result<u64, &'static str> {
        let latest = self
            .mine
            .iter()
            .chain(&self.head)
            .map(|e| e.created_at)
            .max();
        latest.map_or(Ok(0), |at| at.checked_add(1).ok_or("rejected"))
    }
    /// `event` sorts before (wins against) both revisions.
    pub fn followed_by(&self, event: &NostrEvent) -> bool {
        self.mine
            .iter()
            .chain(&self.head)
            .all(|e| compare_events_desc(event, e).is_lt())
    }
    /// `event` is now both the latest valid answer and the revision at its `d`.
    pub fn is(&self, event: &NostrEvent) -> bool {
        [&self.mine, &self.head]
            .iter()
            .all(|e| e.as_ref().is_some_and(|e| e.id == event.id))
    }
}
/// The address of the reader's own answer as `prepare` builds it: valid, with
/// the `d` derived from that address first.
pub fn own(event: &NostrEvent) -> Option<&str> {
    let (address, _) = valid(event)?;
    let d = event
        .tags
        .iter()
        .find(|t| t.first().is_some_and(|n| n == "d"))?;
    (d.get(1)? == &identifier(address)).then_some(address)
}

#[cfg(test)]
#[path = "base_test.rs"]
mod tests;
