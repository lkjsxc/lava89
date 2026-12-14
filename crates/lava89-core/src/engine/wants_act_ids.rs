use super::engine;
use crate::{
    napplet::Manifest,
    store::{Event, Store},
};
use lava89_protocol::NostrFilter;
use std::collections::BTreeSet;

/// Visible acts and, for notes, the exact representative reposts the view names (time_window_order::Order).
pub(super) fn visible_act_ids(
    store: &crate::store::Store,
    view: &engine::View,
    private: &engine::settings::PrivateLists,
    visible: &[crate::store::Event],
) -> std::collections::BTreeSet<String> {
    // The view's own Order, its history bound included, as its rows name reposters.
    act_ids(
        &engine::time_window::Order::for_view(store, view, private),
        store,
        visible,
    )
}

fn act_ids(
    order: &engine::time_window::Order,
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
        }
        // Every row's bounded named representatives, a collapsed repost-of-repost included;
        // never expand their children.
        let reposts = order.representatives(&event.id);
        act_ids.extend(reposts.into_iter().take(3).map(|e| e.id.clone()));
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

#[cfg(test)]
#[path = "wants_act_ids_test.rs"]
mod tests;
