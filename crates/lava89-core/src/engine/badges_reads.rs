//! What a visible badges view asks its read relays for (docs/badges.md,
//! "Relay reads"): the view's own events, the definitions and faces it shows,
//! and the deletions of what it rests on.
use super::{
    ADDRESSES, AWARDS, FENCES, PROFILES, View, definition, follows, held, listed, profile_list,
    reader_scope, recipients, view,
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
    network: &crate::engine::Network,
    sub: &str,
    reader: &mut crate::engine::View,
    hidden: &HashSet<String>,
) -> Vec<(NostrFilter, Query)> {
    // Move the window past answered coordinates even if no definition arrived.
    // Keep a coordinate in flight until every relay serving this view is done.
    let done = &mut reader.badge_reads;
    if !network.verifying {
        let mut settled = BTreeMap::new();
        for r in network.requests.values().filter(|r| {
            r.members.contains(sub)
                && r.page_filter.kinds.as_deref() == Some(&[nip58::KIND_DEFINITION])
        }) {
            let Some([issuer]) = r.page_filter.authors.as_deref() else {
                continue;
            };
            for d in r.page_filter.tags.get("d").into_iter().flatten() {
                let a = format!("{}:{issuer}:{d}", nip58::KIND_DEFINITION);
                *settled.entry(a).or_insert(true) &= r.eose || r.complete;
            }
        }
        done.extend(
            settled
                .into_iter()
                .filter_map(|(a, finished)| finished.then_some(a)),
        );
    }
    plan(store, &reader.query, hidden, done)
}
pub(super) fn plan(
    store: &Store,
    q: &Query,
    hidden: &HashSet<String>,
    done: &mut HashSet<String>,
) -> Vec<(NostrFilter, Query)> {
    let Some(view) = view(q) else {
        return vec![];
    };
    let mut out: Vec<(NostrFilter, Query)> = vec![];
    let mut push = |f: NostrFilter| out.push((f, q.clone()));
    let mut people = BTreeSet::<String>::new();
    let mut hinted: Vec<(NostrFilter, Query)> = vec![];
    // What the view's rows and counts rest on, whose kind-5 deletions are
    // asked for: retained event ids and coordinates, each with its signer.
    let mut fenced = BTreeMap::<String, String>::new();
    let mut coordinates = BTreeMap::<String, String>::new();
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
            // Both list kinds, retained or not: a deleted list may arrive later,
            // and when the selected one goes the other takes its place.
            for kind in [nip58::KIND_PROFILE, nip58::KIND_PROFILE_LEGACY] {
                let d = if kind == nip58::KIND_PROFILE {
                    ""
                } else {
                    nip58::PROFILE_LEGACY_D
                };
                coordinates.insert(format!("{kind}:{h}:{d}"), h.clone());
            }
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
                if let Some(i) = nip58::issuer(address) {
                    fenced.insert(r.award, i.to_owned());
                }
            }
        }
        View::Holder(h) => {
            for item in held(store, h, hidden, |_| false).0 {
                if let Some(award) = &item.award {
                    fenced.insert(award.id.clone(), award.pubkey.clone());
                }
                addresses.push(item.address);
            }
        }
        _ => {
            let scope = reader_scope(store, q.account.as_deref());
            for item in listed(store, &view, &scope, hidden) {
                let issuer = nip58::issuer(&item.address).unwrap_or_default();
                for id in item.evidence {
                    fenced.insert(id, issuer.to_owned());
                }
                addresses.push(item.address);
            }
        }
    }
    let mut unique = HashSet::new();
    addresses.retain(|a| unique.insert(a.clone()));
    // Every definition shown, by coordinate and by the retained event's id;
    // asking for definitions is bounded separately below.
    for address in &addresses {
        let Ok(c) = Coordinate::parse(address) else {
            continue;
        };
        if let Some(event) = store.addressed(&c) {
            fenced.insert(event.id.clone(), c.pubkey.clone());
        }
        people.insert(c.pubkey.clone());
        coordinates.insert(address.clone(), c.pubkey);
    }
    done.retain(|a| unique.contains(a));
    addresses.retain(|a| !done.contains(a));
    addresses.sort_by_key(|a| definition(store, a).is_some());
    addresses.truncate(ADDRESSES);
    let mut issuers = BTreeMap::<String, Vec<String>>::new();
    for address in &addresses {
        if let Ok(c) = Coordinate::parse(address) {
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
    for f in deletions("e", fenced)
        .into_iter()
        .chain(deletions("a", coordinates))
    {
        push(f);
    }
    out.extend(hinted);
    out
}

/// Kind-5 reads (NIP-09) for `targets` by `tag`, each target with its signer,
/// `FENCES` targets to a read. Every target a view's rows and counts rest on
/// is asked for: at most 2000 awards and 120 definitions (18 reads by id) and
/// 122 coordinates (2 by address), and more for a long pinned list. The store
/// applies only a deletion signed by the event's author, so asking can never
/// remove someone else's.
fn deletions(tag: &str, targets: BTreeMap<String, String>) -> Vec<NostrFilter> {
    let targets: Vec<(String, String)> = targets.into_iter().collect();
    targets
        .chunks(FENCES)
        .map(|chunk| {
            let signers: BTreeSet<String> = chunk.iter().map(|(_, s)| s.clone()).collect();
            tagged(
                by(ask(&[5], 200), signers.into_iter().collect()),
                tag,
                chunk.iter().map(|(t, _)| t.clone()).collect(),
            )
        })
        .collect()
}
