//! What each badges view may show, decided against the retained events. An
//! award counts only when `nip58::awards` holds for the person it is counted
//! for: signed by the badge's issuer, naming that badge alone, naming them.
use super::{AWARDS, BADGES, View, awards, profile_list};
use crate::store::{Event, Store};
use lava89_protocol::nip58;
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Status {
    /// The award is retained and agrees.
    Verified,
    /// A pinned badge whose award is still being asked for.
    Checking,
    /// A pinned badge whose award no read relay returned.
    Missing,
}

/// One badge of a holder, pinned ones first in list order.
#[derive(Clone, Debug)]
pub(crate) struct Held {
    pub address: String,
    pub award: Option<Event>,
    /// Place in the holder's profile-badges list.
    pub pinned: Option<usize>,
    pub status: Status,
}

/// A badge in a list view, with the people in scope who received it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Listed {
    pub address: String,
    /// Distinct recipients in scope, newest award first, at most 8.
    pub holders: Vec<String>,
    /// Recipients in scope among the retained awards.
    pub count: usize,
    /// Newest award time (or the definition's time when it has no award yet).
    pub at: u64,
    /// Ids of the awards `count` rests on: each first counted a recipient.
    pub evidence: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Recipient {
    pub pubkey: String,
    pub at: u64,
    pub award: String,
}

fn issuer_hidden(address: &str, hidden: &HashSet<String>) -> bool {
    nip58::issuer(address).is_some_and(|i| hidden.contains(i))
}

/// A holder's badges and how many claims were left out because their award did
/// not agree (a pinned pair whose award is signed by someone else, names another
/// badge or not the holder; an award naming a badge its signer did not issue).
/// `looked(id)`: every read for an award id has finished. A muted holder has
/// nothing shown and nothing counted, like a muted recipient elsewhere.
pub(crate) fn held(
    store: &Store,
    holder: &str,
    hidden: &HashSet<String>,
    looked: impl Fn(&str) -> bool,
) -> (Vec<Held>, usize) {
    let mut out: Vec<Held> = vec![];
    let mut refused = 0;
    if holder.is_empty() || hidden.contains(holder) {
        return (out, 0);
    }
    // Pin claims whose award agrees; such an award is not listed again below.
    let mut claimed = HashSet::<String>::new();
    // Awards behind a refused pin claim, counted once there.
    let mut contested = HashSet::<String>::new();
    let pairs = profile_list(store, holder)
        .map(|l| nip58::pairs(&l))
        .unwrap_or_default();
    for (place, pair) in pairs.into_iter().enumerate() {
        if issuer_hidden(&pair.address, hidden) {
            continue;
        }
        let (award, status) = match store.get(&pair.award) {
            Some(award) => {
                let agrees = nip58::award_address(&award) == Some(pair.address.as_str())
                    && nip58::awards(&award, holder);
                if !agrees {
                    // The claim is refused; the award itself is judged below on
                    // its own, for the badge it really names.
                    refused += 1;
                    contested.insert(award.id.clone());
                    continue;
                }
                claimed.insert(award.id.clone());
                (Some(award), Status::Verified)
            }
            None if looked(&pair.award) => (None, Status::Missing),
            None => (None, Status::Checking),
        };
        out.push(Held {
            address: pair.address,
            award,
            pinned: Some(place),
            status,
        });
    }
    let mut earned = HashSet::<String>::new();
    for award in awards(store, &View::Holder(holder.to_owned())) {
        if claimed.contains(&award.id) || !nip58::recipients(&award).contains(&holder) {
            continue;
        }
        let Some(address) = nip58::award_address(&award).map(str::to_owned) else {
            // Tagged as an award of a badge, signed by someone who did not issue it.
            refused += usize::from(
                !contested.contains(&award.id)
                    && award
                        .tags
                        .iter()
                        .any(|t| t.first().is_some_and(|n| n == "a")),
            );
            continue;
        };
        if issuer_hidden(&address, hidden) || !earned.insert(address.clone()) {
            continue;
        }
        // A pin whose own award has not arrived (or was not found) still shows
        // the badge as earned when another award from its issuer to this
        // holder is retained: the badge is held either way.
        if let Some(pin) = out.iter_mut().find(|h| h.address == address) {
            if pin.status != Status::Verified {
                pin.award = Some(award);
                pin.status = Status::Verified;
            }
            continue;
        }
        if out.len() >= BADGES {
            continue;
        }
        out.push(Held {
            address,
            award: Some(award),
            pinned: None,
            status: Status::Verified,
        });
    }
    (out, refused)
}

/// Badges awarded in a list view, newest award first: everyone on the read
/// relays (`Recent`), or only awards to people the reader follows. Muted
/// issuers and recipients are left out before anything is counted.
pub(crate) fn listed(
    store: &Store,
    view: &View,
    follows: &[String],
    hidden: &HashSet<String>,
) -> Vec<Listed> {
    if !matches!(view, View::Recent | View::Following) {
        return vec![];
    }
    let scope: Option<HashSet<&str>> =
        (*view == View::Following).then(|| follows.iter().map(String::as_str).collect());
    let mut by_address = BTreeMap::<String, (Listed, HashSet<String>)>::new();
    for award in awards(store, view) {
        let Some(address) = nip58::award_address(&award) else {
            continue;
        };
        if issuer_hidden(address, hidden) {
            continue;
        }
        let entry = by_address.entry(address.to_owned()).or_insert_with(|| {
            let listed = Listed {
                address: address.to_owned(),
                ..Listed::default()
            };
            (listed, HashSet::new())
        });
        for key in nip58::recipients(&award) {
            if hidden.contains(key) || scope.as_ref().is_some_and(|s| !s.contains(key)) {
                continue;
            }
            if entry.1.insert(key.to_owned()) {
                if entry.0.evidence.last() != Some(&award.id) {
                    entry.0.evidence.push(award.id.clone());
                }
                entry.0.count += 1;
                entry.0.at = entry.0.at.max(award.created_at);
                if entry.0.holders.len() < 8 {
                    entry.0.holders.push(key.to_owned());
                }
            }
        }
    }
    let mut out: Vec<Listed> = by_address
        .into_values()
        .map(|(l, _)| l)
        .filter(|l| l.count > 0)
        .collect();
    if *view == View::Recent {
        let known: HashSet<String> = out.iter().map(|l| l.address.clone()).collect();
        for event in store.feed(&crate::store::Query {
            kinds: vec![nip58::KIND_DEFINITION],
            limit: 50,
            ..Default::default()
        }) {
            if let Some(d) = nip58::definition(&event)
                && !known.contains(&d.address)
                && !hidden.contains(&d.issuer)
            {
                out.push(Listed {
                    address: d.address,
                    at: event.created_at,
                    ..Listed::default()
                });
            }
        }
    }
    out.sort_by(|a, b| (b.at, &a.address).cmp(&(a.at, &b.address)));
    out.truncate(BADGES);
    out
}

/// Who holds one badge, newest award first, each person once.
pub(crate) fn recipients(store: &Store, view: &View, hidden: &HashSet<String>) -> Vec<Recipient> {
    let View::Badge(address) = view else {
        return vec![];
    };
    if issuer_hidden(address, hidden) {
        return vec![];
    }
    let mut seen = HashSet::<String>::new();
    let mut out = vec![];
    for award in awards(store, view) {
        if nip58::award_address(&award) != Some(address.as_str()) {
            continue;
        }
        for key in nip58::recipients(&award) {
            if !hidden.contains(key) && seen.insert(key.to_owned()) {
                out.push(Recipient {
                    pubkey: key.to_owned(),
                    at: award.created_at,
                    award: award.id.clone(),
                });
            }
        }
        if out.len() >= AWARDS {
            break;
        }
    }
    out.truncate(AWARDS);
    out
}
