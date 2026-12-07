use serde::{Deserialize, Serialize};
use std::collections::HashSet;

use crate::{NostrEvent, is_pubkey, kinds::KIND_FOLLOW_LIST, normalize_relay_url};

#[derive(Debug, Clone, Eq, PartialEq, Serialize, Deserialize)]
pub struct FollowEntry {
    pub pubkey: String,
    pub relay: Option<String>,
    pub petname: Option<String>,
}

fn distinct_tags(event: &NostrEvent) -> impl Iterator<Item = (&str, &[String])> {
    let mut seen = HashSet::new();
    let tags = if event.kind == KIND_FOLLOW_LIST {
        event.tags.as_slice()
    } else {
        &[]
    };
    tags.iter().filter_map(move |tag| {
        let [kind, key, rest @ ..] = tag.as_slice() else {
            return None;
        };
        (kind == "p" && is_pubkey(key) && seen.insert(key.as_str())).then_some((key.as_str(), rest))
    })
}

pub fn follow_entries_from_event(event: &NostrEvent) -> Vec<FollowEntry> {
    distinct_tags(event)
        .map(|(key, rest)| FollowEntry {
            pubkey: key.to_owned(),
            relay: rest.first().and_then(|relay| normalize_relay_url(relay)),
            petname: rest
                .get(1)
                .map(|item| item.trim())
                .filter(|item| !item.is_empty())
                .map(str::to_owned),
        })
        .collect()
}

pub fn following_count(event: &NostrEvent) -> usize {
    distinct_tags(event).count()
}

pub fn dedupe_follow_entries(entries: Vec<FollowEntry>) -> Vec<FollowEntry> {
    let mut seen = HashSet::new();
    entries
        .into_iter()
        .filter(|entry| seen.insert(entry.pubkey.clone()))
        .collect()
}
