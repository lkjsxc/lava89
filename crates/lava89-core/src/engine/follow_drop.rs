//! Tells a reader once that their follow list became much smaller somewhere
//! else. One bounded record per device account, kept in `kv`, holding sizes
//! only. The recovery itself is Follow care.
//!
//! The rule comes from cases (docs/engine-proposals/2026-12-23-follow-drop.md):
//! of 80 real lists that shrank between two signed versions, 60 lost at most
//! four people, none lost between 17% and 32%, and each one past that gap lost
//! twenty or more. People unfollow one at a time; a broken client drops most.
use super::*;
use serde::{Deserialize, Serialize};

pub const KEY: &str = "follow-lists-v1";
/// Small lists shrink by a quarter with one or two ordinary unfollows.
const MIN_GONE: usize = 5;
const MAX_ACCOUNTS: usize = 64;

fn much_smaller(from: usize, to: usize) -> bool {
    let gone = from.saturating_sub(to);
    gone >= MIN_GONE && gone * 4 >= from
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Drop {
    pub from: usize,
    pub to: usize,
}

#[derive(Serialize, Deserialize)]
struct Known {
    id: String,
    /// When the list was signed, seconds.
    at: u64,
    people: usize,
    /// When this device first knew a list of this account, seconds. A list
    /// signed before then was already there: a slow relay is only catching up.
    since: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    drop: Option<Drop>,
}

#[derive(Default)]
pub struct Lists {
    known: BTreeMap<String, Known>,
    /// Accounts taken off this device since start; another Worker's save may still name them.
    removed: std::collections::BTreeSet<String>,
    pub revision: u64,
}

impl Lists {
    /// Malformed state starts empty: the next list is then a first one.
    pub fn restore(&mut self, raw: &str) {
        self.known = serde_json::from_str(raw).unwrap_or_default();
    }
    /// What to save, after taking in what another Worker saved: a tab left open
    /// across a release has its own. The later list wins; for the same list a
    /// notice one of them closed, or knew to be the reader's own edit, is closed.
    pub fn merged(&mut self, saved: Option<&str>) -> String {
        let mut all: BTreeMap<String, Known> = saved
            .and_then(|raw| serde_json::from_str(raw).ok())
            .unwrap_or_default();
        all.retain(|key, _| !self.removed.contains(key));
        for (account, ours) in &mut self.known {
            if let Some(theirs) = all.remove(account) {
                if theirs.id == ours.id {
                    ours.drop = ours.drop.filter(|_| theirs.drop.is_some());
                    ours.since = ours.since.min(theirs.since);
                } else if theirs.at > ours.at {
                    *ours = theirs;
                }
            }
        }
        let rest = MAX_ACCOUNTS.saturating_sub(self.known.len());
        let every: BTreeMap<_, _> = all.iter().take(rest).chain(&self.known).collect();
        serde_json::to_string(&every).unwrap_or_default()
    }
    pub fn drop_of(&self, account: &str) -> Option<Drop> {
        self.known.get(account)?.drop
    }
    /// The reader closed the notice or went to the recovery.
    pub fn told(&mut self, account: &str) {
        if let Some(known) = self.known.get_mut(account)
            && known.drop.take().is_some()
        {
            self.revision += 1;
        }
    }
    fn see(&mut self, account: &str, id: String, at: u64, people: usize, own: bool, now_s: u64) {
        let Some(known) = self.known.get_mut(account) else {
            if self.known.len() < MAX_ACCOUNTS {
                let (since, drop) = (now_s, None);
                let first = Known {
                    id,
                    at,
                    people,
                    since,
                    drop,
                };
                self.known.insert(account.into(), first);
                self.revision += 1;
            }
            return;
        };
        // The Store can hold an older list again after its cache was cleared.
        if known.id == id || at < known.at {
            return;
        }
        let from = known
            .drop
            .map_or(known.people, |d| d.from.max(known.people));
        if !much_smaller(from, people) {
            known.drop = None; // Never small, or whole again.
        } else if !own && at > known.since && much_smaller(known.people, people) {
            known.drop = Some(Drop { from, to: people });
        }
        (known.id, known.at, known.people) = (id, at, people);
        self.revision += 1;
    }
}

impl Engine {
    /// Compares each device account's current list with the last one known.
    pub fn watch_follow_lists<'a>(
        &mut self,
        accounts: impl Iterator<Item = &'a str> + Clone,
        now: u64,
    ) {
        let lists = &mut self.follow_lists;
        let gone: Vec<_> = lists
            .known
            .keys()
            .filter(|key| !accounts.clone().any(|account| account == *key))
            .cloned()
            .collect();
        for key in gone {
            lists.known.remove(&key);
            lists.removed.insert(key);
            lists.revision += 1;
        }
        lists
            .removed
            .retain(|key| !accounts.clone().any(|account| account == key));
        for account in accounts {
            self.see_follow_list(account, false, now);
        }
    }

    /// `own`: the reader signed this list here, so nothing was lost.
    pub(super) fn see_follow_list(&mut self, account: &str, own: bool, now: u64) {
        let Some(list) = self.store.replaceable_lease(account, 3) else {
            return;
        };
        let (id, at) = (crate::store::compact::encode_id(list.id()), list.order.0);
        if self
            .follow_lists
            .known
            .get(account)
            .is_some_and(|k| k.id == id)
        {
            return;
        }
        let people = self.store.follow_keys(account).map_or(0, |keys| keys.len());
        self.follow_lists
            .see(account, id, at, people, own, now / 1000);
    }
}

#[cfg(test)]
#[path = "follow_drop_test.rs"]
mod tests;
