use super::engine;
use crate::{
    napplet::Manifest,
    store::{Event, Store},
};
use lava89_protocol::NostrFilter;
use std::collections::BTreeSet;

pub(super) fn visible_act_ids(
    store: &crate::store::Store,
    visible: &[crate::store::Event],
) -> std::collections::BTreeSet<String> {
    let mut act_ids = std::collections::BTreeSet::new();
    for event in visible {
        if engine::acts::is_act(event.kind) {
            if matches!(event.kind, 6 | 7 | 16) {
                act_ids.insert(event.id.clone());
            }
            if let Some(first) = engine::acts::resolve(store, event).first
                && matches!(first.kind, 6 | 7 | 16)
            {
                act_ids.insert(first.id.clone());
            }
        } else {
            // Only bounded visible repost representatives; never expand their children.
            let mut reposts = engine::acts::reposts(store, &event.id).collect::<Vec<_>>();
            reposts.sort_by(|a, b| (b.created_at, &b.id).cmp(&(a.created_at, &a.id)));
            let mut actors = std::collections::BTreeSet::new();
            act_ids.extend(
                reposts
                    .into_iter()
                    .filter(|e| actors.insert(e.pubkey.clone()))
                    .take(3)
                    .map(|e| e.id.clone()),
            );
        }
        if act_ids.len() >= 120 {
            break;
        }
    }
    act_ids
}

/// Shared Napplet rows show coordinate reactions and read back their deletions.
pub(super) fn napplet_filters(
    store: &Store,
    visible: &[Event],
    include_addresses: bool,
) -> Vec<NostrFilter> {
    let mut addresses = BTreeSet::new();
    let mut acts = BTreeSet::new();
    for event in visible
        .iter()
        .filter(|event| crate::napplet::MANIFEST_KINDS.contains(&event.kind))
        .take(64)
    {
        let Ok(manifest) = Manifest::from_verified(event) else {
            continue;
        };
        if include_addresses && manifest.kind != 5129 {
            addresses.insert(format!(
                "{}:{}:{}",
                manifest.kind, manifest.author, manifest.identifier
            ));
        }
        acts.extend(
            store
                .reactions(&event.id)
                .into_iter()
                .take(120_usize.saturating_sub(acts.len()))
                .map(|reaction| reaction.id.clone()),
        );
    }
    [(7, "a", addresses), (5, "e", acts)]
        .into_iter()
        .filter(|(_, _, targets)| !targets.is_empty())
        .map(|(kind, tag, targets)| NostrFilter {
            kinds: Some(vec![kind]),
            tags: [(tag.into(), targets.into_iter().take(120).collect())].into(),
            limit: Some(200),
            ..Default::default()
        })
        .collect()
}

pub(super) fn count_kinds(events: &[crate::store::Event]) -> Vec<u64> {
    let mut kinds = if events.iter().any(|e| e.kind == 42) {
        if events.iter().any(|e| e.kind != 42) {
            vec![1, 42, 6, 16, 7, 9735]
        } else {
            vec![42, 16, 7, 9735]
        }
    } else {
        vec![1, 6, 7, 9735]
    };
    if events
        .iter()
        .any(|event| matches!(event.kind, 30023 | crate::comments::KIND))
    {
        kinds.push(crate::comments::KIND);
    }
    kinds
}
