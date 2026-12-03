//! Project verified public napplets from the current follow network, not global popularity.
#[path = "activity_napplet_target.rs"]
pub(in crate::engine::wire) mod targets;
use super::hidden;
use crate::{
    engine::{Engine, activity_data},
    napplet::Manifest,
};
use lava89_protocol::NostrFilter;
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use targets::{Target, target};

const PICK_LIMIT: usize = 64;
const ACTOR_SAMPLE: usize = 16;
struct Group {
    target: Target,
    manifest: Option<Manifest>,
    actors: BTreeMap<String, u64>,
    fallback_at: u64,
}
impl Group {
    fn last(&self) -> u64 {
        self.actors.values().copied().max().unwrap_or_default()
    }
}
fn muted(engine: &Engine, account: &str, author: &str) -> bool {
    crate::engine::settings::list_has(
        &engine.store,
        &engine.private_lists,
        Some(account),
        10000,
        "p",
        author,
    )
}
fn groups(engine: &Engine, account: &str, now: u64) -> Vec<Group> {
    let authors: HashSet<_> = activity_data::follows(engine, account)
        .into_iter()
        .collect();
    if authors.is_empty() {
        return vec![];
    }
    let mut groups: BTreeMap<String, Group> = BTreeMap::new();
    let query = crate::store::Query {
        authors: Some(authors.clone()),
        kinds: vec![7, 16],
        until: Some(now / 1000),
        limit: activity_data::MAX_EVENTS,
        ..Default::default()
    };
    for act in engine.store.feed_iter_since(&query, None) {
        if hidden(engine, Some(account), &act) || muted(engine, account, &act.pubkey) {
            continue;
        }
        let Some(target) = target(engine, &act) else {
            continue;
        };
        if matches!(&target, Target::Address(a) if muted(engine, account, &a.pubkey)) {
            continue;
        }
        let entry = groups.entry(target.key()).or_insert_with(|| Group {
            target,
            manifest: None,
            actors: BTreeMap::new(),
            fallback_at: 0,
        });
        let at = act.created_at.saturating_mul(1000);
        entry
            .actors
            .entry(act.pubkey.clone())
            .and_modify(|old| *old = (*old).max(at))
            .or_insert(at);
    }
    let fallback = crate::store::Query {
        authors: Some(authors),
        kinds: vec![35129, 15129],
        until: Some(now / 1000),
        limit: PICK_LIMIT,
        ..Default::default()
    };
    for event in engine.store.feed_iter_since(&fallback, None) {
        if hidden(engine, Some(account), &event) || muted(engine, account, &event.pubkey) {
            continue;
        }
        let Ok(m) = Manifest::from_verified(&event) else {
            continue;
        };
        let target = Target::of_manifest(&m);
        groups.entry(target.key()).or_insert_with(|| Group {
            target,
            manifest: None,
            actors: BTreeMap::new(),
            fallback_at: event.created_at,
        });
    }
    let mut groups: Vec<_> = groups.into_values().collect();
    groups.sort_by(|a, b| {
        b.actors
            .len()
            .cmp(&a.actors.len())
            .then_with(|| b.last().cmp(&a.last()))
            .then_with(|| b.fallback_at.cmp(&a.fallback_at))
            .then_with(|| a.target.key().cmp(&b.target.key()))
    });
    groups
        .into_iter()
        .filter_map(|mut g| {
            if let Some(event) = g.target.event(engine) {
                if event.kind != g.target.kind()
                    || hidden(engine, Some(account), &event)
                    || muted(engine, account, &event.pubkey)
                {
                    return None;
                }
                let mut m = Manifest::from_verified(&event).ok()?;
                let relays = super::super::deep_links::seen_relays(&event.id, &engine.store);
                if !relays.is_empty() {
                    m.share_reference =
                        super::super::generic_face::copy_reference(&event, Some(relays))
                            .map(|(_, reference)| reference);
                }
                g.manifest = Some(m);
            }
            if g.actors.is_empty() && g.manifest.is_none() {
                return None;
            }
            Some(g)
        })
        .take(PICK_LIMIT)
        .collect()
}

pub(super) fn page(
    engine: &Engine,
    account: &str,
    now: u64,
    limit: usize,
    pending: bool,
) -> super::Page {
    let rows = groups(engine, account, now).into_iter().take(limit).map(|g| {
        let mut actors: Vec<_> = g.actors.iter().collect();
        actors.sort_by(|(a, at), (b, bt)| bt.cmp(at).then_with(|| a.cmp(b)));
        let last = g.last();
        let key = g.target.key();
        let ready = g.manifest.is_some();
        let dead = matches!(&g.target, Target::Event { id, .. } if engine.store.verified_deleted(id) || engine.store.verified_expired(id));
        let mut row = json!({
            "kind": "napplet-pick", "key": key,
            "source": if actors.is_empty() { "followed-author" } else { "reacted" },
            "resolution": if ready { "ready" } else if pending && !dead { "loading" } else { "unavailable" },
            "reactors": actors.iter().take(ACTOR_SAMPLE).map(|(pk, at)| json!({"pubkey":pk,"at":at})).collect::<Vec<_>>(),
            "reactorCount": actors.len(),
        });
        if !actors.is_empty() {
            row["lastReactionAt"] = json!(last);
        }
        if let Some(manifest) = g.manifest {
            row["manifest"] = json!(manifest);
        }
        row
    }).collect();
    (rows, None, None, vec![], None)
}

/// First resolve exact IDs (including snapshots); then refresh canonical addresses.
/// Named selectors combine at most eight pairs, with a bounded Cartesian superset;
/// only exact coordinates ever enter the projection.
pub(in crate::engine) fn target_filters(
    engine: &Engine,
    account: &str,
    now: u64,
    addresses: bool,
) -> Vec<NostrFilter> {
    let groups = groups(engine, account, now);
    let mut ids: BTreeMap<u64, Vec<String>> = BTreeMap::new();
    let mut named = Vec::new();
    let mut roots = BTreeSet::new();
    for g in groups {
        if g.actors.is_empty() {
            continue;
        }
        match g.target {
            Target::Event { id, kind }
                if !addresses
                    && g.manifest.is_none()
                    && !engine.store.verified_deleted(&id)
                    && !engine.store.verified_expired(&id) =>
            {
                ids.entry(kind).or_default().push(id);
            }
            Target::Address(a) if addresses && a.kind == 35129 => named.push(a),
            Target::Address(a) if addresses && a.kind == 15129 => {
                roots.insert(a.pubkey);
            }
            _ => {}
        }
    }
    let mut filters: Vec<_> = ids
        .into_iter()
        .map(|(kind, ids)| NostrFilter {
            limit: Some(ids.len() as u64),
            kinds: Some(vec![kind]),
            ids: Some(ids),
            ..Default::default()
        })
        .collect();
    if !roots.is_empty() {
        filters.push(NostrFilter {
            kinds: Some(vec![15129]),
            limit: Some(roots.len() as u64),
            authors: Some(roots.into_iter().collect()),
            ..Default::default()
        });
    }
    filters.extend(named.chunks(8).map(|chunk| {
        let authors: BTreeSet<_> = chunk.iter().map(|a| a.pubkey.clone()).collect();
        let ds: BTreeSet<_> = chunk.iter().map(|a| a.identifier.clone()).collect();
        NostrFilter {
            kinds: Some(vec![35129]),
            limit: Some((authors.len() * ds.len()) as u64),
            authors: Some(authors.into_iter().collect()),
            tags: BTreeMap::from([("d".into(), ds.into_iter().collect())]),
            ..Default::default()
        }
    }));
    filters
}
