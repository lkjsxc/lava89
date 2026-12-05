use crate::{
    kinds::policy,
    store::{Event, Store},
};
use lava89_nips::address::Coordinate;
use lava89_protocol::{NostrEvent, NostrFilter, is_event_id, reply_parent, reply_root};
use std::collections::{HashMap, VecDeque};

pub(super) fn address(target: &str) -> Option<Coordinate> {
    Coordinate::parse(target)
        .ok()
        .filter(|address| policy(address.kind.into()).openable)
}

pub(super) fn address_filter(address: Coordinate) -> NostrFilter {
    let mut filter = NostrFilter {
        authors: Some(vec![address.pubkey]),
        kinds: Some(vec![address.kind.into()]),
        limit: Some(1),
        ..Default::default()
    };
    if address.kind >= 30000 {
        filter.tags.insert("d".into(), vec![address.identifier]);
    }
    filter
}

pub(super) fn focus(store: &Store, target: &str) -> Option<String> {
    if is_event_id(target) {
        return store
            .get(target)
            .is_none_or(|event| policy(event.kind).openable)
            .then(|| target.to_owned());
    }
    store
        .addressed(&address(target)?)
        .map(|event| event.id.clone())
}

pub(super) fn extra_filter(store: &Store, query: &super::Query) -> Option<NostrFilter> {
    let target = query.target.as_deref()?;
    if let Some(address) = address(target) {
        let mut replies = query.clone();
        replies.target = Some(store.addressed(&address)?.id.clone());
        return Some(super::query::filter(store, &replies));
    }
    (is_event_id(target) && store.get(target).is_none()).then(|| NostrFilter {
        ids: Some(vec![target.to_owned()]),
        limit: Some(1),
        ..Default::default()
    })
}

/// Bounded NIP-22 root and address scopes in addition to NIP-10's `#e` read.
/// Each filter has one tag namespace; NIP-01 filters cannot OR `#E` and `#A`.
pub(super) fn comment_filters(store: &Store, query: &super::Query) -> Vec<NostrFilter> {
    let Some(target) = query.target.as_deref() else {
        return Vec::new();
    };
    use crate::comments::{self, Evidence, Identity, KIND};
    let id = focus(store, target);
    let event = id.as_deref().and_then(|id| store.get(id));
    let mut filters = Vec::new();
    let mut push = |tag: &str, key: String| {
        filters.push(NostrFilter {
            kinds: Some(vec![KIND]),
            tags: [(tag.into(), vec![key])].into_iter().collect(),
            limit: Some(200),
            ..Default::default()
        });
    };
    if let Some(event) = event.as_ref().filter(|event| event.kind == KIND) {
        if let Some(relation) = comments::relation(event)
            && relation.parent_evidence(store) != Evidence::Invalid
        {
            match &relation.root.identity {
                Identity::Address(coordinate) => push("A", coordinate.to_string()),
                Identity::Event(root) => push("E", root.clone()),
                Identity::External(_) => {}
            }
            push("e", event.id.clone());
            if let Identity::Address(coordinate) = relation.root.identity
                && store.addressed(&coordinate).is_none()
            {
                filters.push(address_filter(coordinate));
            }
        }
    } else {
        if let Some(id) = id {
            push("E", id);
        }
        if let Some(address) = address(target)
            .map(|coordinate| coordinate.to_string())
            .or_else(|| event.as_ref().and_then(|event| comments::address(event)))
        {
            push("A", address);
        }
    }
    filters
}

/// The note an event answers in a thread: its reply parent, else (outside channels) its root.
pub(crate) fn parent(store: &Store, event: &NostrEvent) -> Option<String> {
    if event.kind == 1111 {
        return crate::comments::parent(store, event);
    }
    policy(event.kind)
        .thread_parent
        .then(|| {
            reply_parent(event).or_else(|| {
                policy(event.kind)
                    .thread_root
                    .then(|| reply_root(event))
                    .flatten()
            })
        })
        .flatten()
}

/// Temporary indexes bounded by the retained event store. Build before
/// filtering/windowing so hidden parents still contribute to reply depth.
type Positions = HashMap<String, (&'static str, usize)>;
pub(super) fn positions(store: &Store, focus: &str) -> Positions {
    classify(store, &store.thread(focus), focus).0
}
fn classify(store: &Store, events: &[Event], focus: &str) -> (Positions, Vec<String>) {
    let mut ancestors = Vec::new();
    let by_id: HashMap<_, _> = events.iter().map(|e| (e.id.as_str(), e)).collect();
    let mut children: HashMap<String, Vec<&str>> = HashMap::new();
    for event in events {
        if let Some(id) = parent(store, event) {
            children.entry(id).or_default().push(&event.id);
        }
    }
    let mut positions = HashMap::from([(focus.to_owned(), ("focus", 0))]);
    let mut current = by_id.get(focus).copied();
    while let Some(event) = current {
        current = None;
        if let Some(id) = parent(store, event) {
            if positions.contains_key(&id) {
                break;
            }
            positions.insert(id.clone(), ("ancestor", 0));
            ancestors.push(id.clone());
            current = by_id.get(id.as_str()).copied();
        }
        // A root identity can still identify an ancestor across a gap.
        if current.is_none()
            && let Some(root) = if event.kind == crate::comments::KIND {
                crate::comments::root(store, event)
            } else if policy(event.kind).thread_root {
                reply_root(event)
            } else {
                None
            }
            && !positions.contains_key(&root)
        {
            positions.insert(root.clone(), ("ancestor", 0));
            ancestors.push(root.clone());
            current = by_id.get(root.as_str()).copied();
        }
    }
    let mut queue = VecDeque::from([(focus, 0)]);
    for event in events {
        if !positions.contains_key(&event.id)
            && crate::comments::root(store, event).as_deref() == Some(focus)
            && parent(store, event).is_some_and(|id| !by_id.contains_key(id.as_str()))
        {
            // A root member with a missing parent starts a branch without an attached edge.
            positions.insert(event.id.clone(), ("reply", 1));
            queue.push_back((&event.id, 1));
        }
    }
    while let Some((id, depth)) = queue.pop_front() {
        for child in children.get(id).into_iter().flatten() {
            if !positions.contains_key(*child) {
                positions.insert((*child).to_owned(), ("reply", depth + 1));
                queue.push_back((child, depth + 1));
            }
        }
    }
    (positions, ancestors)
}

/// Ancestors follow their reply chain above the focus, independently of clocks or
/// ID ties. Replies retain the store's timestamp/ID order and existing depths.
pub(super) fn ordered(store: &Store, focus: &str) -> Vec<Event> {
    let events = store.thread(focus);
    let (positions, ancestors) = classify(store, &events, focus);
    let by_id: HashMap<_, _> = events
        .iter()
        .map(|event| (event.id.as_str(), event))
        .collect();
    let mut out: Vec<_> = ancestors
        .into_iter()
        .rev()
        .filter_map(|id| by_id.get(id.as_str()).map(|event| (*event).clone()))
        .collect();
    if let Some(event) = by_id.get(focus) {
        out.push((*event).clone());
    }
    out.extend(events.into_iter().filter(|event| {
        positions
            .get(&event.id)
            .is_some_and(|(role, _)| *role == "reply")
    }));
    out
}

/// One bounded address-scoped reaction read, in addition to the exact event read.
pub(super) fn napplet_reaction_filter(store: &Store, query: &super::Query) -> Option<NostrFilter> {
    let event = store.get(&focus(store, query.target.as_deref()?)?)?;
    let m = crate::napplet::Manifest::from_verified(&event).ok()?;
    if m.kind == 5129 {
        return None;
    }
    let mut filter = NostrFilter {
        kinds: Some(vec![7]),
        limit: Some(200),
        ..Default::default()
    };
    filter.tags.insert(
        "a".into(),
        vec![format!("{}:{}:{}", m.kind, m.author, m.identifier)],
    );
    Some(filter)
}
