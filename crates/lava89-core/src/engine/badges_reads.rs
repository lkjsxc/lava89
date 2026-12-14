//! What a visible badges view asks its read relays for (docs/badges.md,
//! "Relay reads"): the view's own events, the definitions and faces it shows,
//! and the deletions of what it rests on.
use super::{
    ADDRESSES, AWARDS, FENCES, PROFILES, View, awards, definition, follows, held, listed,
    profile_list, recipients, view,
};
use crate::{engine::protocol::Query, store::Store};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrFilter, nip58};
use std::collections::{BTreeMap, BTreeSet, HashSet};

fn ask(kinds: &[u64], limit: usize) -> NostrFilter {
    NostrFilter {
        kinds: Some(kinds.to_vec()),
        limit: Some(limit as u64),
        ..Default::default()
    }
}
fn tagged(mut f: NostrFilter, name: &str, values: Vec<String>) -> NostrFilter {
    f.tags.insert(name.into(), values);
    f
}
fn by(mut f: NostrFilter, authors: Vec<String>) -> NostrFilter {
    f.authors = Some(authors);
    f
}

/// Relay reads for one visible badges view, each with the query it serves.
/// `hidden` is the reader's muted people, the same set the rows are cut by: a
/// muted holder's badges are not asked for, and definitions and faces are
/// asked for what the view can show.
pub(in crate::engine) fn wants(
    store: &Store,
    q: &Query,
    hidden: &HashSet<String>,
) -> Vec<(NostrFilter, Query)> {
    let Some(view) = view(q) else {
        return vec![];
    };
    let mut out: Vec<(NostrFilter, Query)> = vec![];
    let mut push = |f: NostrFilter| out.push((f, q.clone()));
    let mut people = BTreeSet::<String>::new();
    let mut hinted: Vec<(NostrFilter, Query)> = vec![];
    // Retained events the view rests on, by signer, whose kind-5 deletions are asked for.
    let mut fenced = BTreeMap::<String, String>::new();
    match &view {
        View::Holder(h) if h.is_empty() || hidden.contains(h) => return vec![],
        View::Holder(h) => {
            people.insert(h.clone());
            push(by(ask(&[nip58::KIND_PROFILE], 1), vec![h.clone()]));
            push(tagged(
                by(ask(&[nip58::KIND_PROFILE_LEGACY], 1), vec![h.clone()]),
                "d",
                vec![nip58::PROFILE_LEGACY_D.into()],
            ));
            push(tagged(
                ask(&[nip58::KIND_AWARD], AWARDS),
                "p",
                vec![h.clone()],
            ));
            let list = profile_list(store, h);
            if let Some(list) = &list {
                fenced.insert(list.id.clone(), list.pubkey.clone());
            }
            for pair in list.map(|l| nip58::pairs(&l)).unwrap_or_default() {
                if store.get(&pair.award).is_none() {
                    // The award may live only where the holder said it does.
                    let mut query = q.clone();
                    query.filters.relay_hints = pair
                        .relay
                        .as_deref()
                        .and_then(crate::engine::settings::strict_relay)
                        .into_iter()
                        .collect();
                    let mut f = ask(&[nip58::KIND_AWARD], 1);
                    f.ids = Some(vec![pair.award]);
                    hinted.push((f, query));
                }
            }
        }
        View::Badge(address) => {
            let issuer = nip58::issuer(address).unwrap_or_default().to_owned();
            people.insert(issuer.clone());
            push(tagged(
                by(ask(&[nip58::KIND_AWARD], AWARDS), vec![issuer]),
                "a",
                vec![address.clone()],
            ));
        }
        View::Following => {
            let keys = follows(store, q);
            if keys.is_empty() {
                return vec![];
            }
            push(tagged(ask(&[nip58::KIND_AWARD], AWARDS), "p", keys));
        }
        View::Recent => {
            push(ask(&[nip58::KIND_AWARD], AWARDS));
            push(ask(&[nip58::KIND_DEFINITION], 50));
        }
    }
    // Addresses in the order the view shows them; ones without a retained
    // definition go first, so a long list cannot starve its later badges.
    let mut addresses: Vec<String> = vec![];
    match &view {
        View::Badge(address) => {
            addresses.push(address.clone());
            for r in recipients(store, &view, hidden) {
                if people.len() < PROFILES {
                    people.insert(r.pubkey);
                }
                if fenced.len() < FENCES
                    && let Some(i) = nip58::issuer(address)
                {
                    fenced.insert(r.award, i.to_owned());
                }
            }
        }
        View::Holder(h) => {
            for item in held(store, h, hidden, |_| false).0 {
                if let Some(award) = &item.award
                    && fenced.len() < FENCES
                {
                    fenced.insert(award.id.clone(), award.pubkey.clone());
                }
                addresses.push(item.address);
            }
        }
        _ => {
            for item in listed(store, &view, &follows(store, q), hidden) {
                addresses.push(item.address);
            }
            // The newest retained awards the counts can rest on.
            for award in awards(store, &view) {
                if fenced.len() >= FENCES {
                    break;
                }
                if nip58::award_address(&award).is_some() {
                    fenced.insert(award.id.clone(), award.pubkey.clone());
                }
            }
        }
    }
    let mut unique = HashSet::new();
    addresses.retain(|a| unique.insert(a.clone()));
    addresses.sort_by_key(|a| definition(store, a).is_some());
    addresses.truncate(ADDRESSES);
    let mut issuers = BTreeMap::<String, Vec<String>>::new();
    for address in &addresses {
        if let Ok(c) = Coordinate::parse(address) {
            people.insert(c.pubkey.clone());
            issuers.entry(c.pubkey).or_default().push(c.identifier);
        }
    }
    for (issuer, ids) in &issuers {
        let limit = ids.len();
        push(tagged(
            by(ask(&[nip58::KIND_DEFINITION], limit), vec![issuer.clone()]),
            "d",
            ids.clone(),
        ));
    }
    let faces: Vec<String> = people.into_iter().take(PROFILES).collect();
    if !faces.is_empty() {
        let limit = faces.len();
        push(by(ask(&[0], limit), faces));
    }
    for f in deletions(fenced, &issuers, &addresses) {
        push(f);
    }
    out.extend(hinted);
    out
}

/// Kind-5 reads for what a badges view rests on (NIP-09): deletions of its
/// retained awards and profile list by id, and of its badge definitions by
/// address, each asked of its own signer. The store applies only a deletion
/// signed by the event's author, so asking can never remove someone else's.
fn deletions(
    fenced: BTreeMap<String, String>,
    issuers: &BTreeMap<String, Vec<String>>,
    addresses: &[String],
) -> Vec<NostrFilter> {
    let mut out = vec![];
    if !fenced.is_empty() {
        let signers: BTreeSet<String> = fenced.values().cloned().collect();
        out.push(tagged(
            by(ask(&[5], 200), signers.into_iter().collect()),
            "e",
            fenced.into_keys().collect(),
        ));
    }
    if !addresses.is_empty() {
        out.push(tagged(
            by(ask(&[5], 200), issuers.keys().cloned().collect()),
            "a",
            addresses.to_vec(),
        ));
    }
    out
}
