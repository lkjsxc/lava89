//! Project an authenticated own contact list without inserting it or consulting
//! the canonical winner. An older signed version can still be useful evidence.
use super::{Id, NostrEvent, Store, decode_id};
use std::{collections::HashSet, sync::Arc};

pub(crate) const MAX_LIST_BYTES: usize = 512 * 1024;
const MAX_TAGS: usize = 4096;

#[derive(Clone, Copy)]
pub(crate) enum Rejection {
    Malformed,
    Oversize,
    DeletedOrExpired,
}

pub(crate) struct Candidate {
    pub id: String,
    pub created_at: u64,
    pub members: Arc<[Id]>,
    expires: Option<u64>,
}

impl Candidate {
    /// Only called after exact equality with a verified lease or protocol verification.
    pub fn verified(event: &NostrEvent, author: &str, as_of: u64) -> Result<Self, Rejection> {
        use Rejection::*;
        if event.kind != 3 || event.pubkey != author || event.created_at > as_of {
            return Err(Malformed);
        }
        if event.tags.len() > MAX_TAGS
            || super::event_payload_bytes(event) > MAX_LIST_BYTES
            || serde_json::to_vec(event).map_err(|_| Malformed)?.len() > MAX_LIST_BYTES
        {
            return Err(Oversize);
        }
        let expires = lava89_nips::metadata::expiration_tags(&event.tags).map_err(|_| Malformed)?;
        let mut seen = HashSet::new();
        let mut members = Vec::new();
        for tag in &event.tags {
            match tag.first().map(String::as_str) {
                None | Some("") => return Err(Malformed),
                Some("p") => {
                    let key = tag.get(1).and_then(|s| decode_id(s)).ok_or(Malformed)?;
                    if seen.insert(key) {
                        members.push(key);
                    }
                }
                _ => {}
            }
        }
        Ok(Self {
            id: event.id.clone(),
            created_at: event.created_at,
            members: members.into(),
            expires,
        })
    }
    pub fn allowed(&self, store: &Store, author: &str, now: u64) -> bool {
        allowed(store, author, now, &self.id, self.created_at, self.expires)
    }

    pub fn stamp(&self) -> Stamp {
        Stamp {
            id: self.id.clone(),
            created_at: self.created_at,
            expires: self.expires,
        }
    }
}

/// Which signed list a read saw, without its members: enough to tell later
/// whether it was deleted, expired or outranked.
#[derive(Clone)]
pub(crate) struct Stamp {
    pub id: String,
    pub created_at: u64,
    expires: Option<u64>,
}

impl Stamp {
    pub fn allowed(&self, store: &Store, author: &str, now: u64) -> bool {
        allowed(store, author, now, &self.id, self.created_at, self.expires)
    }
}

fn allowed(store: &Store, author: &str, now: u64, id: &str, at: u64, exp: Option<u64>) -> bool {
    !exp.is_some_and(|at| at <= now.max(store.clock_seconds()))
        && !store.verified_expired(id)
        && !store.was_deleted(id, author)
        && !store.deleted_coordinate(author, 3, "", at)
}

impl Store {
    pub(crate) fn recovery_base(
        &self,
        author: &str,
        now: u64,
    ) -> Result<Option<Candidate>, Rejection> {
        let Some(lease) = self.replaceable_lease(author, 3) else {
            return Ok(None);
        };
        if lease.wire_bytes > MAX_LIST_BYTES || lease.tags.iter().nth(MAX_TAGS).is_some() {
            return Err(Rejection::Oversize);
        }
        let list = Candidate::verified(&lease.to_nostr(), author, now)?;
        if !list.allowed(self, author, now) {
            return Err(Rejection::DeletedOrExpired);
        }
        Ok(Some(list))
    }
}
