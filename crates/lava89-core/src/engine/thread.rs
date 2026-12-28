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
    let id = focus(store, target);
    // A comment on a zap has the scope of what was zapped, or of the receipt itself.
    let receipt = id
        .as_deref()
        .and_then(|id| store.get(id))
        .filter(|event| event.kind == 9735);
    let Some(scope) = receipt
        .as_deref()
        .and_then(super::zaps::Target::claimed)
        .and_then(|zapped| zapped.reference(store))
        .or(id)
        .or_else(|| address(target).map(|coordinate| coordinate.to_string()))
    else {
        return Vec::new();
    };
    let scoped = store.get(&scope);
    let mut roots: Vec<_> = scoped
        .as_ref()
        .and_then(|event| crate::comments::root(store, event))
        .or_else(|| is_event_id(&scope).then(|| scope.clone()))
        .into_iter()
        .chain(receipt.map(|event| event.id.clone()))
        .collect();
    roots.dedup();
    let mut filters = Vec::new();
    if !roots.is_empty() {
        let mut filter = NostrFilter {
            kinds: Some(vec![1111]),
            limit: Some(200),
            ..Default::default()
        };
        filter.tags.insert("E".into(), roots);
        filters.push(filter);
    }
    let address = address(&scope)
        .map(|coordinate| coordinate.to_string())
        .or_else(|| {
            let event = scoped.as_ref()?;
            crate::comments::address(event).or_else(|| crate::comments::root_address(event))
        });
    if let Some(address) = address {
        let mut filter = NostrFilter {
            kinds: Some(vec![1111]),
            limit: Some(200),
            ..Default::default()
        };
        filter.tags.insert("A".into(), vec![address]);
        filters.push(filter);
    }
    filters
}

/// The note a NIP-10 reply answers: its reply mark, else (outside channels) the root it names alone.
fn replied(event: &NostrEvent) -> Option<String> {
    let policy = policy(event.kind);
    policy
        .thread_parent
        .then(|| {
            reply_parent(event).or_else(|| policy.thread_root.then(|| reply_root(event)).flatten())
        })
        .flatten()
}

/// The one rule for what an event answers: threads, feeds, Notifications and Activity all ask here.
pub(crate) fn parent(store: &Store, event: &NostrEvent) -> Option<String> {
    if event.kind == 1111 {
        return crate::comments::parent(store, event);
    }
    replied(event)
}

/// Whether an event answers anything. A comment always does, be it a web page or an event nobody has sent yet.
pub(super) fn answers(event: &NostrEvent) -> bool {
    event.kind == 1111 || replied(event).is_some()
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
            // A zap is no row under what was zapped, so the answers to it stand there in its place.
            let zapped = by_id
                .get(id.as_str())
                .filter(|event| event.kind == 9735 && id != focus)
                .and_then(|zap| super::zaps::Target::claimed(zap)?.reference(store));
            let id = zapped.unwrap_or(id);
            children.entry(id).or_default().push(&event.id);
        }
    }
    let mut positions = HashMap::from([(focus.to_owned(), ("focus", 0))]);
    let mut current = by_id.get(focus).copied();
    while let Some(event) = current {
        let Some(id) = parent(store, event) else {
            break;
        };
        if positions.contains_key(&id) {
            break;
        }
        positions.insert(id.clone(), ("ancestor", 0));
        ancestors.push(id.clone());
        current = by_id.get(id.as_str()).copied();
        // A root tag can still identify a cached ancestor across a cache gap.
        if current.is_none()
            && policy(event.kind).thread_root
            && let Some(root) = reply_root(event)
            && !positions.contains_key(&root)
        {
            positions.insert(root.clone(), ("ancestor", 0));
            ancestors.push(root.clone());
            current = by_id.get(root.as_str()).copied();
        }
    }
    let mut queue = VecDeque::from([(focus, 0)]);
    // A deleted or unknown reply must not take the replies under it along: they still name the
    // focus as their root. Their depth is at least two, below the note that is not here.
    for event in events {
        let root = if event.kind == 1111 {
            crate::comments::root(store, event)
        } else {
            reply_root(event).filter(|_| policy(event.kind).thread_root)
        };
        if root.as_deref() == Some(focus)
            && parent(store, event)
                .is_some_and(|id| id != focus && !by_id.contains_key(id.as_str()))
            && !positions.contains_key(&event.id)
        {
            positions.insert(event.id.clone(), ("reply", 2));
            queue.push_back((&event.id, 2));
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
    let address = format!("{}:{}:{}", m.kind, m.author, m.identifier);
    filter.tags.insert("a".into(), vec![address]);
    Some(filter)
}
