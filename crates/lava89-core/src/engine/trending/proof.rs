use super::{Engine, types::*};
use crate::store::compact::{Id, decode_id};

/// A single proof survives publication. Appends affect coverage only. Removed
/// bodies, changed context tombstones and preview edits cross the redaction fence.
pub(super) struct Proof {
    pub account: String,
    pub reads: Vec<String>,
    pub follows: Option<Id>,
    pub mute: Option<String>,
    pub expires: Option<u64>,
    redaction: u64,
    private_revision: Option<u64>,
}
impl Proof {
    pub fn capture(engine: &Engine, account: &str, cohort: Cohort) -> Result<Self, Error> {
        let store = &engine.store;
        if decode_id(account).is_none() || store.redaction == u64::MAX {
            return Err(Error::AccountUnavailable);
        }
        let mut reads = Vec::new();
        for (url, enabled) in &engine.network.configured_reads {
            if *enabled {
                if reads.len() == 64 || url.len() > 255 {
                    return Err(Error::Restricted);
                }
                reads.push(url.clone());
            }
        }
        let follows = if cohort == Cohort::Follows {
            let list = store
                .replaceable_lease(account, 3)
                .ok_or(Error::CohortUnavailable)?;
            if list.tags.iter().len() > super::budget::FOLLOWS {
                return Err(Error::CohortUnavailable);
            }
            Some(*list.id())
        } else {
            None
        };
        let list = store.replaceable_lease(account, 10000);
        let mute = list.map(|l| l.id_hex());
        // A missing list is empty only after this account's own finished lookup.
        if mute.is_none() && !engine.network.list_loaded(store, account, 10000) {
            return Err(Error::PolicyUnavailable);
        }
        let private_revision = if let Some(l) = list.filter(|l| !l.content.is_empty()) {
            let id = l.id_hex();
            if !engine.private_lists.contains_key(&id)
                || !engine.private_reads.mute_ready(account, &id)
            {
                return Err(Error::PolicyUnavailable);
            }
            Some(engine.private_reads.revision)
        } else {
            None
        };
        Ok(Self {
            account: account.to_owned(),
            reads,
            follows,
            mute,
            private_revision,
            redaction: store.redaction,
            expires: None,
        })
    }

    /// Publication re-checks that an absent mute list is still proven absent.
    pub fn policy_known(&self, engine: &Engine) -> bool {
        self.mute.is_some()
            || engine
                .network
                .list_loaded(&engine.store, &self.account, 10000)
    }

    pub fn current(&self, engine: &Engine, account: Option<&str>, now: u64) -> bool {
        let store = &engine.store;
        account == Some(&self.account)
            && self.redaction == store.redaction
            && self
                .expires
                .is_none_or(|s| s > (now / 1000).max(store.clock_seconds()))
            && self.follows.is_none_or(|id| {
                store
                    .replaceable_lease(&self.account, 3)
                    .is_some_and(|e| e.id() == &id)
            })
            && self.mute
                == store
                    .replaceable_lease(&self.account, 10000)
                    .map(|e| e.id_hex())
            && self.private_revision.is_none_or(|r| {
                r == engine.private_reads.revision
                    && self.mute.as_ref().is_some_and(|id| {
                        engine.private_lists.contains_key(id)
                            && engine.private_reads.mute_ready(&self.account, id)
                    })
            })
            && engine
                .network
                .configured_reads
                .iter()
                .filter_map(|(url, read)| read.then_some(url))
                .eq(&self.reads)
    }
}
