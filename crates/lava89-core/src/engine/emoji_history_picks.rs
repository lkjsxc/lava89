//! Bounded aggregation of the newest own public reactions.
use crate::store::{Query, Store};
use lava89_protocol::NostrEvent;
use serde::Serialize;
use std::collections::BTreeMap;

pub(super) const MAX_EVENTS: usize = 500;
pub(super) const MAX_PICKS: usize = 48;
const HALF_LIFE_MS: f64 = 14.0 * 86_400_000.0;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Pick {
    pub emoji: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub address: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub set: Option<String>,
    pub n: usize,
    pub at: u64,
}

fn picked(store: &Store, event: &NostrEvent, account: &str) -> Option<Pick> {
    let text = event.content.trim();
    if text.len() > 256 || text.is_empty() || matches!(text, "+" | "-") {
        return None;
    }
    let mut pick = Pick {
        emoji: text.into(),
        url: None,
        address: None,
        source: None,
        set: None,
        n: 1,
        at: event.created_at.saturating_mul(1000),
    };
    if let Some(code) = lava89_protocol::custom_emoji_reaction_shortcode(text) {
        if code.len() > 64 {
            return None;
        }
        let emoji = event
            .tags
            .iter()
            .take(4096)
            .rev()
            .filter(|tag| {
                tag.get(1) == Some(&code) && tag.get(2).is_some_and(|url| url.len() <= 2048)
            })
            .find_map(|tag| lava89_protocol::custom_emoji_tag(tag))?;
        let address = emoji
            .address
            .or_else(|| {
                event
                    .tags
                    .iter()
                    .take(4096)
                    .filter(|tag| tag.first().is_some_and(|name| name == "a"))
                    .filter_map(|tag| tag.get(1))
                    .find(|value| {
                        value.len() <= 327 && lava89_protocol::valid_custom_emoji_address(value)
                    })
                    .cloned()
            })
            .filter(|address| address.len() <= 327);
        let (_, set) = crate::engine::emoji::details(store, event, &code, &emoji.url);
        pick.source = Some(
            address
                .clone()
                .unwrap_or_else(|| format!("10030:{account}:")),
        );
        pick.url = Some(emoji.url);
        pick.address = address;
        pick.set = set;
    } else if !super::unicode::is_emoji(text) {
        return None;
    }
    Some(pick)
}

/// The newest 500 own kind-7 events up to `until` (seconds), newest first; equal dates are ordered by event ID.
fn newest(store: &Store, account: &str, until: u64) -> Vec<crate::store::Event> {
    store.feed(&Query {
        kinds: vec![7],
        authors: Some([account.into()].into_iter().collect()),
        until: Some(until),
        limit: MAX_EVENTS,
        ..Default::default()
    })
}

/// How many of those the store holds, and the oldest date among them: where the next relay page starts.
pub(super) fn held(store: &Store, account: &str, until: u64) -> (usize, Option<u64>) {
    let events = newest(store, account, until);
    (
        events.len(),
        events.iter().map(|event| event.created_at).min(),
    )
}

/// Count only the newest 500 kind-7 events, including non-emoji events in that bound.
pub(super) fn aggregate(store: &Store, account: &str, now: u64) -> Vec<Pick> {
    let mut picks = BTreeMap::<(String, Option<String>, Option<String>), Pick>::new();
    for event in newest(store, account, now / 1000) {
        let Some(pick) = picked(store, &event, account) else {
            continue;
        };
        let key = (pick.emoji.clone(), pick.url.clone(), pick.source.clone());
        picks
            .entry(key)
            .and_modify(|kept| {
                kept.n += 1;
                if pick.at > kept.at {
                    kept.at = pick.at;
                }
            })
            .or_insert(pick);
    }
    let mut picks: Vec<_> = picks.into_values().collect();
    let weight = |pick: &Pick| {
        pick.n as f64 * 0.5_f64.powf(now.saturating_sub(pick.at) as f64 / HALF_LIFE_MS)
    };
    picks.sort_by(|a, b| {
        weight(b)
            .total_cmp(&weight(a))
            .then_with(|| b.at.cmp(&a.at))
            .then_with(|| a.emoji.cmp(&b.emoji))
            .then_with(|| a.source.cmp(&b.source))
            .then_with(|| a.url.cmp(&b.url))
    });
    if let Some(index) = picks
        .iter()
        .enumerate()
        .max_by_key(|(index, pick)| (pick.at, std::cmp::Reverse(*index)))
        .map(|(i, _)| i)
    {
        let latest = picks.remove(index);
        picks.insert(0, latest);
    }
    picks.truncate(MAX_PICKS);
    picks
}
