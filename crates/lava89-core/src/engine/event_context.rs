//! Exact public event edges, shared by projection and visible-reference planning.
//! Feed/profile: two edges; thread: three; notifications/activity: one.
//! Missing targets within that budget are deduplicated into the existing
//! 120-ID reference lane, never beyond an explicit cut.
use crate::store::{Event, Store};
use lava89_protocol::{EventReferenceKind, NostrEvent, event_references, is_event_id};
use std::collections::BTreeSet;

pub(super) const WIDTH: usize = 8;
pub(super) const NODES: usize = 8;
pub(super) const FEED_DEPTH: usize = 2;
pub(super) const THREAD_DEPTH: usize = 3;
pub(super) const NOTIFICATION_DEPTH: usize = 1;

pub(super) fn edges(store: &Store, event: &NostrEvent) -> Vec<(&'static str, String)> {
    if matches!(event.kind, 6 | 7 | 16) {
        return super::acts::target(event)
            .map(|id| {
                (
                    if event.kind == 7 {
                        "reaction"
                    } else {
                        "repost"
                    },
                    id,
                )
            })
            .into_iter()
            .collect();
    }
    if event.kind == 9735 {
        return super::zaps::Target::claimed(event)
            .and_then(|target| target.reference(store))
            .map(|id| ("zap", id))
            .into_iter()
            .collect();
    }
    let mut seen = BTreeSet::new();
    super::thread::parent(store, event)
        .into_iter()
        .map(|id| ("reply", id))
        .chain(event_references(event).into_iter().filter_map(|reference| {
            matches!(
                reference.kind,
                EventReferenceKind::Quote | EventReferenceKind::NostrEvent
            )
            .then_some(("quote", reference.id))
        }))
        .filter(|(_, id)| is_event_id(id) && seen.insert(id.clone()))
        .take(WIDTH)
        .collect()
}

// Only unresolved nodes within the drawing budget join the existing ID lane.
// A cut is an invitation to open another view, not a prefetch request.
pub(super) fn missing(
    store: &Store,
    roots: &[Event],
    depth: usize,
    allowed: impl Fn(&Event) -> bool,
    near: Option<&[String]>,
) -> Vec<String> {
    #[allow(clippy::too_many_arguments)]
    fn walk(
        store: &Store,
        event: &Event,
        depth: usize,
        left: &mut usize,
        seen: &mut BTreeSet<String>,
        missing: &mut BTreeSet<String>,
        allowed: &impl Fn(&Event) -> bool,
        near: Option<&[String]>,
    ) {
        if depth == 0 || *left == 0 || missing.len() >= 120 || !allowed(event) {
            return;
        }
        for (relation, id) in edges(store, event) {
            if *left == 0 || missing.len() >= 120 {
                break;
            }
            // A zapped address with no revision here is asked for by zap_wants.rs, not by ID.
            if !is_event_id(&id) || !seen.insert(id.clone()) {
                continue;
            }
            *left -= 1;
            if relation == "quote" && near.is_some_and(|ids| !ids.contains(&id)) {
                continue;
            }
            if let Some(target) = store.get(&id) {
                walk(
                    store,
                    &target,
                    depth - 1,
                    left,
                    seen,
                    missing,
                    allowed,
                    None,
                );
            } else if !store.verified_deleted(&id) && !store.verified_expired(&id) {
                missing.insert(id);
            }
        }
    }
    let mut missing = BTreeSet::new();
    for root in roots.iter().take(301) {
        let mut left = NODES;
        walk(
            store,
            root,
            depth,
            &mut left,
            &mut BTreeSet::from([root.id.clone()]),
            &mut missing,
            &allowed,
            near,
        );
        if missing.len() >= 120 {
            break;
        }
    }
    missing.into_iter().collect()
}

pub(super) fn depth(source: super::protocol::Source) -> usize {
    match source {
        super::protocol::Source::Notifications => NOTIFICATION_DEPTH,
        super::protocol::Source::Thread => THREAD_DEPTH,
        _ => FEED_DEPTH,
    }
}

pub(super) fn extend_missing(
    ids: &mut Vec<String>,
    store: &Store,
    q: &super::protocol::Query,
    private: &super::settings::PrivateLists,
    visible: &[Event],
    network: &super::network::Network,
    near: Option<&[String]>,
) {
    for id in missing(
        store,
        visible,
        depth(q.source),
        |event| {
            crate::kinds::policy(event.kind).openable
                && super::visibility::reason(store, q, event, private).is_none()
        },
        near,
    ) {
        if ids.len() >= 120 {
            break;
        }
        if !ids.contains(&id)
            && network.reference_lookup(&id) == super::reference_lookup::State::Loading
        {
            ids.push(id);
        }
    }
}
