//! The grace window, dispatch, fresh-list rebuild and delayed signature all
//! validate the original selection. Never substitute another revision's people.
use super::*;
use crate::engine::{
    follow_packs,
    protocol::{FollowSelection, Query, Source},
};
use std::collections::HashSet;

impl Engine {
    pub fn check_follow_selection(
        &self,
        account: &str,
        selection: &FollowSelection,
    ) -> Result<(), &'static str> {
        selection.validate()?;
        let query = Query {
            source: Source::FollowPacks,
            account: Some(account.into()),
            target: selection.address.clone(),
            ..Default::default()
        };
        let muted = follow_packs::muted_people(&self.store, &query, &self.private_lists);
        let members: Option<HashSet<_>> = match &selection.revision {
            Some(revision) => {
                let event = follow_packs::selected(&self.store, &query, &muted)
                    .filter(|event| event.id == *revision)
                    .ok_or("stale-list")?;
                Some(follow_packs::members(&event).0.into_iter().collect())
            }
            None => None,
        };
        let follows = self.store.follow_keys(account).unwrap_or_default();
        let mut adds = false;
        for key in &selection.pubkeys {
            if members.as_ref().is_some_and(|m| !m.contains(key)) {
                return Err("stale-list");
            }
            if follows.contains(key) {
                continue;
            }
            if key == account || muted.contains(key) {
                return Err("rejected");
            }
            adds = true;
        }
        adds.then_some(()).ok_or("rejected")
    }

    pub(super) fn follow_many(
        &self,
        e: &mut UnsignedNostrEvent,
        selection: &FollowSelection,
    ) -> Result<(), &'static str> {
        self.check_follow_selection(&e.pubkey, selection)?;
        e.kind = 3;
        let mut keys = selection.pubkeys.iter();
        let first = keys.next().ok_or("rejected")?;
        self.edit_list(e, "p", first.clone(), true)?;
        let follows = self.store.follow_keys(&e.pubkey).unwrap_or_default();
        for key in keys.filter(|p| !follows.contains(p)) {
            e.tags.push(vec!["p".into(), key.clone()]);
        }
        // A longer list could not be read back by the next recovery.
        if selection.address.is_none() && e.tags.len() > 4096 {
            return Err("too-large");
        }
        Ok(())
    }
}
