//! NIP-58 badges, parsed from signed events alone. A badge definition is kind
//! 30009; an award is kind 8, signed by the definition's author, with one `a`
//! tag naming it and `p` tags naming who received it. A person's displayed
//! badges are ordered `a`/`e` pairs in kind 10008 or, in the deprecated form
//! NIP-58 still asks clients to read, kind 30008 with `d` = `profile_badges`.
//! Nothing here looks anything up; whether a pair's award exists and agrees is
//! decided against the store by the engine (`engine/badges_check.rs`).
use crate::{NostrEvent, NostrTag, is_event_id, is_pubkey, nip96::valid_https_url};

pub const KIND_DEFINITION: u64 = 30009;
pub const KIND_AWARD: u64 = 8;
pub const KIND_PROFILE: u64 = 10008;
pub const KIND_PROFILE_LEGACY: u64 = 30008;
pub const PROFILE_LEGACY_D: &str = "profile_badges";
/// Tags read from any one event; a larger event is read only this far.
const MAX_TAGS: usize = 1024;
/// Pairs read from one profile list.
pub const MAX_PAIRS: usize = 64;
const MAX_IDENTIFIER: usize = 256;
const MAX_URL: usize = 2048;
const MAX_NAME: usize = 120;
const MAX_DESCRIPTION: usize = 1000;
/// The thumbnail edge, in device pixels, a badge card wants: a 64px box at 2x.
pub const THUMB_TARGET: u32 = 128;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Definition {
    /// `30009:<issuer>:<d>`.
    pub address: String,
    pub issuer: String,
    pub identifier: String,
    pub name: Option<String>,
    pub description: Option<String>,
    /// The full image, for a detail view or a press.
    pub image: Option<String>,
    /// The picture a card draws: the best thumbnail for `THUMB_TARGET`, else `image`.
    pub thumb: Option<String>,
}

/// One displayed badge in a profile list, in list order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pair {
    pub address: String,
    pub award: String,
    pub relay: Option<String>,
}

fn tags(event: &NostrEvent) -> impl Iterator<Item = &NostrTag> {
    event.tags.iter().take(MAX_TAGS)
}
fn first<'a>(event: &'a NostrEvent, name: &str) -> Option<&'a str> {
    tags(event)
        .find(|t| t.first().is_some_and(|n| n == name))
        .and_then(|t| t.get(1))
        .map(String::as_str)
}
fn text(value: Option<&str>, max: usize) -> Option<String> {
    let value = value?.trim();
    (!value.is_empty()).then(|| value.chars().take(max).collect())
}
fn url(value: &str) -> Option<String> {
    (value.len() <= MAX_URL)
        .then(|| valid_https_url(value.trim()))
        .flatten()
        .map(|u| u.to_string())
}
/// `30009:<pubkey>:<d>` with a lowercase key and a bounded, non-empty identifier.
pub fn valid_address(value: &str) -> bool {
    let mut parts = value.splitn(3, ':');
    parts.next() == Some("30009")
        && parts.next().is_some_and(is_pubkey)
        && parts
            .next()
            .is_some_and(|d| !d.is_empty() && d.len() <= MAX_IDENTIFIER)
}
/// The issuer named by a valid definition address.
pub fn issuer(address: &str) -> Option<&str> {
    valid_address(address).then(|| &address[6..70])
}

fn edge(dimensions: Option<&String>) -> Option<u32> {
    let (w, h) = dimensions?.split_once('x')?;
    let (w, h) = (w.trim().parse::<u32>().ok()?, h.trim().parse::<u32>().ok()?);
    (w > 0 && h > 0).then_some(w.min(h))
}
/// The smallest sized thumbnail at least `target` wide; when every sized one
/// is smaller, the full image if there is one, else the largest. An unsized
/// thumbnail is taken only when no sized one is usable.
pub fn thumb(event: &NostrEvent, target: u32) -> Option<String> {
    let mut sized: Vec<(u32, String)> = vec![];
    let mut unsized_first: Option<String> = None;
    for tag in tags(event).filter(|t| t.first().is_some_and(|n| n == "thumb")) {
        let Some(link) = tag.get(1).and_then(|v| url(v)) else {
            continue;
        };
        match edge(tag.get(2)) {
            Some(px) => sized.push((px, link)),
            None => {
                unsized_first.get_or_insert(link);
            }
        }
    }
    let image = first(event, "image").and_then(url);
    if let Some((_, link)) = sized
        .iter()
        .filter(|(px, _)| *px >= target)
        .min_by_key(|(px, _)| *px)
    {
        return Some(link.clone());
    }
    unsized_first
        .or(image)
        .or_else(|| sized.into_iter().max_by_key(|(px, _)| *px).map(|s| s.1))
}

pub fn definition(event: &NostrEvent) -> Option<Definition> {
    if event.kind != KIND_DEFINITION || !is_pubkey(&event.pubkey) {
        return None;
    }
    let identifier = first(event, "d").filter(|d| !d.is_empty() && d.len() <= MAX_IDENTIFIER)?;
    Some(Definition {
        address: format!("30009:{}:{identifier}", event.pubkey),
        issuer: event.pubkey.clone(),
        identifier: identifier.to_owned(),
        name: text(first(event, "name"), MAX_NAME),
        description: text(first(event, "description"), MAX_DESCRIPTION),
        image: first(event, "image").and_then(url),
        thumb: thumb(event, THUMB_TARGET),
    })
}

/// The definition an award names, only when the award's own signer is that
/// definition's author: nobody else can award someone's badge. Authority is
/// decided on the whole event, never on the first `MAX_TAGS` tags: an award
/// with more tags than that, with no `a` tag, with an `a` tag without a value,
/// or with two `a` values that differ, names no badge. The same address
/// repeated is one badge.
pub fn award_address(event: &NostrEvent) -> Option<&str> {
    if event.kind != KIND_AWARD || event.tags.len() > MAX_TAGS {
        return None;
    }
    let mut named: Option<&str> = None;
    for tag in event
        .tags
        .iter()
        .filter(|t| t.first().is_some_and(|n| n == "a"))
    {
        let value = tag.get(1)?.as_str();
        if named.is_some_and(|first| first != value) {
            return None;
        }
        named = Some(value);
    }
    let address = named?;
    (issuer(address) == Some(event.pubkey.as_str())).then_some(address)
}

/// Valid recipient keys of an award, in tag order, each once.
pub fn recipients(event: &NostrEvent) -> Vec<&str> {
    let mut seen = std::collections::HashSet::new();
    tags(event)
        .filter(|t| t.first().is_some_and(|n| n == "p"))
        .filter_map(|t| t.get(1).map(String::as_str))
        .filter(|k| is_pubkey(k) && seen.insert(*k))
        .collect()
}
pub fn awards(event: &NostrEvent, holder: &str) -> bool {
    award_address(event).is_some() && recipients(event).contains(&holder)
}

/// Whether `event` is a profile-badges list in either form NIP-58 names.
pub fn profile_list(event: &NostrEvent) -> bool {
    event.kind == KIND_PROFILE
        || (event.kind == KIND_PROFILE_LEGACY && first(event, "d") == Some(PROFILE_LEGACY_D))
}

/// Ordered pairs: an `a` tag naming a badge definition, immediately followed by
/// the `e` tag of its award. An `a` without its `e`, or an `e` without its `a`,
/// is ignored (NIP-58). A badge listed twice keeps its first place.
pub fn pairs(event: &NostrEvent) -> Vec<Pair> {
    if !profile_list(event) {
        return vec![];
    }
    let list: Vec<&NostrTag> = tags(event).collect();
    let mut out: Vec<Pair> = vec![];
    for (i, tag) in list.iter().enumerate() {
        if tag.first().is_none_or(|n| n != "a") {
            continue;
        }
        let (Some(address), Some(next)) = (tag.get(1), list.get(i + 1)) else {
            continue;
        };
        if next.first().is_none_or(|n| n != "e") || !valid_address(address) {
            continue;
        }
        let Some(award) = next.get(1).filter(|id| is_event_id(id)) else {
            continue;
        };
        if out.iter().any(|p| &p.address == address) {
            continue;
        }
        out.push(Pair {
            address: address.clone(),
            award: award.clone(),
            relay: next.get(2).filter(|r| !r.is_empty()).cloned(),
        });
        if out.len() == MAX_PAIRS {
            break;
        }
    }
    out
}

#[cfg(test)]
#[path = "nip58_test.rs"]
mod tests;
