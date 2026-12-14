use super::{budget::*, terms::Keys, types::*};
use crate::{
    engine::acts,
    store::compact::{Id, decode_id},
};
use lava89_protocol::NostrEvent;
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

pub(super) type Term = (TermKind, Arc<str>);
pub(super) struct Note {
    pub id: Id,
    pub author: Id,
    pub at: u64,
    pub reaction: u32,
    pub repost: u32,
    pub union: u32,
}

// No hash iteration determines admission or ranking. Indices refer only to
// append-only vectors; both maps and vectors reserve their full bound once.
pub(super) struct Votes {
    pub terms: Vec<(Term, u32)>,
    pub notes: Vec<Note>,
    dictionary: HashMap<Term, u16>,
    targets: HashMap<Id, u16>,
    terms_by_author: HashSet<(Id, u16)>,
    acts_by_author: HashMap<(Id, u16), u8>,
    // Per author: term keys, act targets, admitted notes.
    limits: HashMap<Id, (u8, u8, u8)>,
}
impl Votes {
    pub fn reserve(follows: usize) -> Result<(Self, usize), Error> {
        // One Arc per distinct key (2 counters, 96 UTF-8 bytes, allocator
        // rounding). 1 MiB covers 512 rule objects plus 64 KiB policy text,
        // normalized key tree, one 8 KiB event, Unicode buffers, top rows,
        // wire, reads, metadata and allocator padding including transient copies.
        let bytes = table::<Id>(follows)
            + table::<(Term, u16)>(TERMS)
            + TERMS * (size_of::<(Term, u32)>() + 160)
            + table::<(Id, u16)>(NOTES)
            + NOTES * size_of::<Note>()
            + table::<(Id, u16)>(PAIRS)
            + table::<((Id, u16), u8)>(ACTS)
            + table::<(Id, (u8, u8, u8))>(NOTES + ACTS)
            + 1024 * 1024;
        if bytes > SCRATCH {
            return Err(Error::Restricted);
        }
        let votes = Self {
            terms: Vec::with_capacity(TERMS),
            notes: Vec::with_capacity(NOTES),
            dictionary: HashMap::with_capacity(TERMS),
            targets: HashMap::with_capacity(NOTES),
            terms_by_author: HashSet::with_capacity(PAIRS),
            acts_by_author: HashMap::with_capacity(ACTS),
            limits: HashMap::with_capacity(NOTES + ACTS),
        };
        // Compare the actual reservations to the preflight, including spare
        // buckets. Do not depend on the allocator returning exactly the hint.
        if votes.reservations(follows) > bytes {
            return Err(Error::Restricted);
        }
        Ok((votes, bytes))
    }

    pub(super) fn reservations(&self, follows: usize) -> usize {
        table::<Id>(follows)
            + table::<(Term, u16)>(self.dictionary.capacity())
            + self.terms.capacity() * (size_of::<(Term, u32)>() + 160)
            + table::<(Id, u16)>(self.targets.capacity())
            + self.notes.capacity() * size_of::<Note>()
            + table::<(Id, u16)>(self.terms_by_author.capacity())
            + table::<((Id, u16), u8)>(self.acts_by_author.capacity())
            + table::<(Id, (u8, u8, u8))>(self.limits.capacity())
            + 1024 * 1024
    }

    pub fn author_full(&self, author: &str) -> bool {
        decode_id(author).is_some_and(|a| self.limits.get(&a).is_some_and(|l| l.2 == AUTHOR_NOTES))
    }
    #[cfg(test)]
    pub(super) fn authors(&self) -> usize {
        self.limits.len()
    }

    pub fn note(&mut self, body: &NostrEvent, keys: Keys, c: &mut Coverage, work: &mut Work) {
        let (Some(id), Some(author)) = (decode_id(&body.id), decode_id(&body.pubkey)) else {
            return;
        };
        self.targets.insert(id, self.notes.len() as u16);
        self.notes.push(Note {
            id,
            author,
            at: body.created_at,
            reaction: 0,
            repost: 0,
            union: 0,
        });
        c.admitted_notes += 1;
        let limit = self.limits.entry(author).or_default();
        limit.2 += 1;
        let count = &mut limit.0;
        for (kind, key) in keys {
            if *count == 32 {
                break;
            }
            work.operations += 1;
            let term = (kind, Arc::<str>::from(key));
            let index = self.dictionary.get(&term).copied();
            if index.is_some_and(|i| self.terms_by_author.contains(&(author, i))) {
                continue;
            }
            if self.terms_by_author.len() == PAIRS || (index.is_none() && self.terms.len() == TERMS)
            {
                c.resource_omitted += 1;
                continue;
            }
            let i = index.unwrap_or_else(|| {
                let i = self.terms.len() as u16;
                self.dictionary.insert(term.clone(), i);
                self.terms.push((term, 0));
                i
            });
            self.terms_by_author.insert((author, i));
            self.terms[i as usize].1 += 1;
            c.term_pairs += 1;
            *count += 1;
        }
    }

    pub fn act(&mut self, body: &NostrEvent, c: &mut Coverage) -> bool {
        let Some(target) = acts::target(body)
            .as_deref()
            .and_then(decode_id)
            .and_then(|id| self.targets.get(&id))
            .copied()
        else {
            c.unresolved_targets += 1;
            return false;
        };
        let note = &mut self.notes[target as usize];
        let Some(actor) = decode_id(&body.pubkey) else {
            return false;
        };
        if note.author == actor || !consistent(body, &note.author) {
            return false;
        }
        let key = (actor, target);
        let bits = self.acts_by_author.get(&key).copied().unwrap_or_default();
        // Only a new actor-target pair takes act capacity; repeats cost raw visits only.
        // A refused actor gets no entry, so limits stay within NOTES + ACTS authors.
        if bits == 0 {
            if self.limits.get(&actor).is_some_and(|l| l.1 == 32) {
                c.author_capped += 1;
                return false;
            }
            if self.acts_by_author.len() == ACTS {
                c.resource_omitted += 1;
                return false;
            }
            self.limits.entry(actor).or_default().1 += 1;
            note.union += 1;
            c.target_pairs += 1;
        }
        let bit = if body.kind == 7 {
            c.admitted_reactions += 1;
            if bits & 1 == 0 {
                note.reaction += 1;
            }
            1
        } else {
            c.admitted_reposts += 1;
            if bits & 2 == 0 {
                note.repost += 1;
            }
            2
        };
        self.acts_by_author.insert(key, bits | bit);
        true
    }
}

// The last p/e identify the direct target. Earlier p/e may name ancestors.
// NIP-10 e authors occupy the fifth field, not the marker position.
fn consistent(event: &NostrEvent, author: &Id) -> bool {
    let last = |name: &str| {
        event
            .tags
            .iter()
            .rev()
            .find(|t| t.first().is_some_and(|k| k == name))
    };
    let matches = |v: &str| decode_id(v).as_ref() == Some(author);
    last("p").is_none_or(|t| t.get(1).is_some_and(|v| matches(v)))
        && last("e")
            .and_then(|t| t.get(4))
            .is_none_or(|v| v.is_empty() || matches(v))
        && event
            .tags
            .iter()
            .filter(|t| t.first().is_some_and(|k| k == "k"))
            .all(|t| t.get(1).is_some_and(|v| v == "1"))
}
