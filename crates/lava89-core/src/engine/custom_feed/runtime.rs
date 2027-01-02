use super::{Branch, compile};
use crate::{
    engine::{Query, View, network::Network, query},
    store::{Event, Store},
};
use lava89_protocol::NostrFilter;
use std::collections::HashSet;

pub(in crate::engine) fn events(store: &Store, query: &Query) -> Vec<Event> {
    let branches = compile(store, query).branches;
    let Some(read) = query.filters.applet.as_ref().filter(|read| read.finite) else {
        return candidates(store, &branches);
    };
    let mut seen = HashSet::new();
    let mut events = Vec::new();
    for branch in &branches {
        let mut page = candidates(store, std::slice::from_ref(branch));
        page.retain(|event| !read.events || super::applet::raw(event));
        page.sort_by(|a, b| (b.created_at, &a.id).cmp(&(a.created_at, &b.id)));
        page.truncate(branch.filter.limit.unwrap_or(50) as usize);
        events.extend(page.into_iter().filter(|e| seen.insert(e.id.clone())));
    }
    events
}

pub(in crate::engine) fn candidates(store: &Store, branches: &[Branch]) -> Vec<Event> {
    let mut seen = HashSet::new();
    let mut events = Vec::new();
    for branch in branches {
        let filter = &branch.filter;
        if let Some(ids) = &filter.ids {
            events.extend(
                ids.iter()
                    .filter_map(|id| store.get(id))
                    .filter(|event| branch.matches(store, event) && seen.insert(event.id.clone())),
            );
        } else {
            let mut selection = query::store_query(filter, store.len());
            // The indexed mention selector only represents one value.
            if filter.tags.get("p").is_some_and(|values| values.len() > 1) {
                selection.mention = None;
            }
            events.extend(
                store
                    .feed_iter_since(&selection, filter.since)
                    .filter(|event| branch.matches(store, event) && seen.insert(event.id.clone())),
            );
        }
    }
    events
}

pub(in crate::engine) fn wants(store: &Store, view: &View) -> Vec<(NostrFilter, Query)> {
    let plan = compile(store, &view.query);
    let mut wants = plan
        .branches
        .into_iter()
        .flat_map(|branch| {
            let page = view
                .custom_history
                .iter()
                .find(|(head, _)| head == &branch.filter)
                .map(|(_, page)| page.clone());
            let mut q = view.query.clone();
            q.filters.custom_feed = None;
            q.filters.custom_relays = branch.relays;
            [(branch.filter, q.clone())]
                .into_iter()
                .chain(page.map(|page| (page, q)))
        })
        .collect::<Vec<_>>();
    let mut q = view.query.clone();
    q.filters.custom_feed = None;
    wants.extend(plan.lists.into_iter().map(|filter| (filter, q.clone())));
    wants
}

// Only coordinate leaves give a custom feed a one-event limit. Applets
// can set that same page size on an arbitrary timeline.
fn coordinate_read(view: &View, filter: &NostrFilter) -> bool {
    view.query.filters.applet.is_none() && filter.limit == Some(1)
}

pub(in crate::engine) fn exhausted(network: &Network, store: &Store, view: &View) -> bool {
    let plan = compile(store, &view.query);
    !network.verifying
        && plan
            .lists
            .iter()
            .all(|filter| network.page_finished(filter))
        && plan.branches.iter().all(|branch| {
            let active = view
                .custom_history
                .iter()
                .find(|(head, _)| head == &branch.filter)
                .map_or(&branch.filter, |(_, page)| page);
            if let Some(ids) = &active.ids {
                return ids.iter().all(|id| {
                    network.lookup_settled(id)
                        || store.lease(id).is_some()
                            && branch.relays.as_ref().is_none_or(|relays| {
                                store.seen_on(id).iter().any(|relay| relays.contains(relay))
                            })
                });
            }
            if coordinate_read(view, active) {
                return network.page_finished(active);
            }
            store.eviction_gap(active).is_none() && network.page_exhausted(active)
        })
}

pub(in crate::engine) fn advance(network: &Network, store: &Store, view: &mut View) -> bool {
    let plan = compile(store, &view.query);
    view.custom_history
        .retain(|(head, _)| plan.branches.iter().any(|branch| &branch.filter == head));
    let mut changed = false;
    for branch in plan.branches {
        let head = branch.filter;
        if head.ids.is_some() || coordinate_read(view, &head) {
            continue;
        }
        let prior = view
            .custom_history
            .iter_mut()
            .find(|(filter, _)| filter == &head);
        let active = prior.as_ref().map_or(&head, |(_, page)| page);
        if network.page_finished(active)
            && !network.page_exhausted(active)
            && let Some(until) = network.page_cursor(active)
            && active.until != Some(until)
        {
            let mut page = head.clone();
            page.until = Some(until);
            if let Some((_, prior)) = prior {
                *prior = page;
            } else {
                view.custom_history.push((head, page));
            }
            changed = true;
        }
    }
    changed
}

pub(in crate::engine) fn search_capable(network: &Network, url: &str) -> bool {
    use crate::engine::relay_browse::InfoState;
    network.relays.get(url).is_some_and(
        |relay| matches!(&relay.info, InfoState::Ready(info) if info.nips.contains(&50)),
    )
}

pub(in crate::engine) fn notices(store: &Store, network: &Network, query: &Query) -> Vec<String> {
    let plan = compile(store, query);
    if let Some(error) = plan.error {
        return vec![error.to_owned()];
    }
    let mut notices = plan.unsupported;
    for branch in &plan.branches {
        if branch.filter.search.is_some()
            && !branch
                .relays
                .as_deref()
                .unwrap_or(&network.relay_order)
                .iter()
                .any(|url| permitted_search(network, url, branch.relays.is_some()))
        {
            notices.insert("search-relays".into());
        }
    }
    notices.into_iter().collect()
}

pub(in crate::engine) fn routes(network: &Network, q: &Query, filter: &NostrFilter) -> Vec<String> {
    q.filters
        .custom_relays
        .as_deref()
        .unwrap_or(&network.relay_order)
        .iter()
        .filter(|url| {
            // An applet relay override may use readers already permitted by the reader.
            // Admitting an arbitrary relay here could trigger account authentication there.
            (q.filters.applet.is_none()
                || q.filters.custom_relays.is_none()
                || network.known.get(*url).is_some_and(|usage| usage.read))
                && (filter.search.is_none()
                    || permitted_search(network, url, q.filters.custom_relays.is_some()))
        })
        .cloned()
        .collect()
}

pub(in crate::engine) fn specific_routes(q: &Query, filter: &NostrFilter) -> bool {
    q.source == super::super::protocol::Source::Custom
        && (q.filters.custom_relays.is_some() || filter.search.is_some())
}

pub(in crate::engine) fn admit_routes(
    network: &mut Network,
    q: &Query,
    filter: &NostrFilter,
    now: u64,
) -> Vec<String> {
    if q.filters.applet.is_none() {
        for url in q.filters.custom_relays.iter().flatten() {
            if network.admit_reader(url, now) {
                network.custom_readers.insert(url.clone());
            }
        }
    }
    routes(network, q, filter)
}

fn permitted_search(network: &Network, url: &str, explicit: bool) -> bool {
    search_capable(network, url)
        && (explicit || network.known.get(url).is_some_and(|usage| usage.search))
}
