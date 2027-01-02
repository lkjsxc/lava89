use super::{Engine, budget::*, proof::Proof, terms::normalize, types::Error};
use crate::engine::query_hidden::{mute_thread, muted_hashtag, muted_word};
use crate::store::compact::Id;
use lava89_protocol::NostrEvent;
use std::collections::{BTreeSet, HashSet};

pub(super) struct Candidate {
    pub body: NostrEvent,
    pub sources: u64,
    pub expires: Option<u64>,
    lower: String,
    thread: [Option<String>; 2],
    next: usize,
    payload: usize,
}
impl Candidate {
    pub fn new(body: NostrEvent, sources: u64, expires: Option<u64>, payload: usize) -> Self {
        Self {
            // Kind 6 embeds serialized event JSON. Its target already passed
            // the note policy before it can receive any repost votes.
            lower: if body.kind == 6 {
                String::new()
            } else {
                body.content.to_lowercase()
            },
            thread: mute_thread(&body),
            body,
            sources,
            expires,
            next: 0,
            payload,
        }
    }
}
enum Rule {
    Person(String),
    Thread(String),
    Word(String),
    Tag(String),
}

#[derive(Default)]
pub(super) struct Policy {
    // Signed follows only. Empty Some remains distinct from All.
    pub follows: Option<HashSet<Id>>,
    rules: Vec<Rule>,
    pub suppressed: BTreeSet<String>,
    text: usize,
    offset: usize,
    tags: usize,
}
impl Policy {
    fn add(&mut self, key: &str, raw: &str) -> Result<(), Error> {
        if raw.is_empty() {
            return Ok(());
        }
        let rule = match key {
            "p" => Rule::Person(raw.to_owned()),
            "e" => Rule::Thread(raw.to_owned()),
            "word" | "t" => {
                let norm = normalize(raw).ok_or(Error::PolicyUnavailable)?;
                let norm = norm.trim().strip_prefix('#').unwrap_or(norm.trim());
                self.text += norm.len();
                self.suppressed.insert(norm.to_owned());
                if key == "word" {
                    Rule::Word(raw.to_lowercase())
                } else {
                    Rule::Tag(raw.to_owned())
                }
            }
            _ => return Ok(()),
        };
        self.text += match &rule {
            Rule::Word(v) => v.len(),
            _ => raw.len(),
        };
        if self.text > TEXT || self.rules.len() == RULES {
            return Err(Error::PolicyUnavailable);
        }
        self.rules.push(rule);
        Ok(())
    }

    // Consume one compact tag at a time. No materialized kind 3 / 10000 or
    // repeated copies of private tags. None means yield or continue setup.
    pub fn prepare(&mut self, e: &Engine, proof: &Proof, work: &mut Work) -> Result<bool, Error> {
        let account = &proof.account;
        let store = &e.store;
        if proof.follows.is_some() {
            let list = store
                .replaceable_lease(account, 3)
                .ok_or(Error::CohortUnavailable)?;
            let keys = self
                .follows
                .get_or_insert_with(|| HashSet::with_capacity(list.tags.iter().len()));
            if table::<Id>(keys.capacity()) > table::<Id>(list.tags.iter().len()) {
                return Err(Error::Restricted);
            }
            if let Some(tag) = list.tags.at(self.offset) {
                if !work.charge(65, 65) {
                    return Ok(false);
                }
                self.offset += 1;
                work.operations += 1;
                if tag.first().is_some_and(|k| k.as_str() == Some("p"))
                    && let Some(key) = tag.get(1).and_then(|v| v.key())
                    && key != list.pubkey()
                {
                    keys.insert(*key);
                }
                return Ok(false);
            }
        }
        let public = store.replaceable_lease(account, 10000);
        let private = proof
            .mute
            .as_ref()
            .and_then(|id| e.private_lists.get(id))
            .map(Vec::as_slice)
            .unwrap_or_default();
        let n = public.map_or(0, |l| l.tags.iter().len());
        if n + private.len() > RULES {
            return Err(Error::PolicyUnavailable);
        }
        let i = self.tags;
        let owned;
        let (key, value) = if i < n {
            let tag = public
                .and_then(|list| list.tags.at(i))
                .ok_or(Error::PolicyUnavailable)?;
            owned = tag.get(1).map(|field| field.text());
            (tag.first().and_then(|k| k.as_str()), owned.as_deref())
        } else if let Some(tag) = private.get(i - n) {
            (
                tag.first().map(String::as_str),
                tag.get(1).map(String::as_str),
            )
        } else if let Some((k, v, _)) = store.mute_previews(account).nth(i - n - private.len()) {
            (Some(k), Some(v))
        } else {
            return Ok(true);
        };
        if let (Some(k @ ("p" | "e" | "t" | "word")), Some(v)) = (key, value) {
            if v.len() > 4096 {
                return Err(Error::PolicyUnavailable);
            }
            if !work.charge(v.len(), v.len() + 64) {
                return Ok(false);
            }
            if store.reader_mute_member(account, k, v) != Some(false) {
                self.add(k, v)?;
            }
        }
        self.tags += 1;
        work.operations += 1;
        Ok(false)
    }

    pub fn allows(&self, author: &Id) -> bool {
        self.follows.as_ref().is_none_or(|set| set.contains(author))
    }

    /// A long policy resumes at the next comparison, never admits a prefix.
    pub fn hidden(&self, c: &mut Candidate, work: &mut Work) -> Option<bool> {
        while let Some(rule) = self.rules.get(c.next) {
            let cost = match rule {
                Rule::Person(v) | Rule::Thread(v) => 192 + v.len(),
                Rule::Word(v) => c.lower.len() + v.len(),
                Rule::Tag(v) => c.payload + v.len(),
            };
            if !work.charge(0, cost) {
                return None;
            }
            c.next += 1;
            let matched = match rule {
                Rule::Person(v) => *v == c.body.pubkey,
                Rule::Thread(v) => *v == c.body.id || c.thread.iter().flatten().any(|id| id == v),
                Rule::Word(v) => muted_word(&c.lower, v),
                Rule::Tag(v) => c.body.tags.iter().any(|tag| {
                    tag.first().is_some_and(|k| k == "t")
                        && tag.get(1).is_some_and(|t| muted_hashtag(t, v))
                }),
            };
            if matched {
                return Some(true);
            }
        }
        Some(false)
    }
}
