use super::super::{self as engine, event_context, protocol::Source, query};
use lava89_nips::address::Coordinate;
use lava89_protocol::NostrFilter;
#[path = "wants_act_ids.rs"]
mod wants_act_ids;
#[derive(Default)]
pub(super) struct ViewWants {
    pub filters: Vec<NostrFilter>,
    pub addresses: Vec<(Coordinate, Vec<String>)>,
    pub hints: Vec<(String, Vec<String>)>,
    pub polls: Vec<crate::store::Event>,
    pub following_authors: Option<engine::hydration::Authors>,
}
pub(super) fn requests(
    store: &crate::store::Store,
    network: &engine::network::Network,
    v: &engine::View,
    enabled: bool,
    private: &engine::settings::PrivateLists,
    policies: &mut engine::weights::PlanWeights<'_>,
    now: u64,
) -> ViewWants {
    let q = &v.query;
    if query::signed_out(q) {
        return ViewWants::default();
    }
    if q.source == Source::People {
        return ViewWants {
            filters: engine::hydration::people_wants(store, network, q, policies, now),
            ..ViewWants::default()
        };
    }
    let mut result = engine::time_window::head(store, v);
    if q.source == Source::TheirHome
        && let Some(target) = &q.target
    {
        // Separate filters preserve each replaceable kind's one-result budget.
        for kind in [3, 10000] {
            result.push(NostrFilter {
                kinds: Some(vec![kind]),
                authors: Some(vec![target.clone()]),
                limit: Some(1),
                ..Default::default()
            });
        }
    }
    result.extend(engine::channels::wants(store, q));
    result.extend(engine::profile_more::saved_wants(store, q));
    result.extend(v.history.clone());
    if query::followed_articles(q) || q.source == Source::Search {
        result.retain(|f| f.authors.as_ref().is_none_or(|authors| !authors.is_empty()));
    }
    if let Some(f) = engine::history::notification_filter(store, q) {
        result.push(f);
        result.extend(v.notification_history.clone());
    }
    if q.source == Source::Thread {
        result.extend(engine::thread::extra_filter(store, q));
        result.extend(engine::thread::comment_filters(store, q));
        result.extend(engine::thread::napplet_reaction_filter(store, q));
    }
    if let Some(account) = &q.account {
        result.push(engine::pins::filter(account));
        let kinds: Vec<_> = [0, 3, 10000, 10003, 10002, 10030, 10063]
            .into_iter()
            .filter(|k| store.replaceable(account, *k).is_none())
            .collect();
        if !kinds.is_empty() {
            result.push(NostrFilter {
                authors: Some(vec![account.clone()]),
                kinds: Some(kinds),
                limit: Some(7),
                ..Default::default()
            });
        }
    }
    let window = engine::window_memo::current(store, network, v, enabled, private);
    // Refill can cross the retained store. Hidden rows consume neither count streams nor reference capacity.
    let visible: Vec<_> = window
        .events
        .iter()
        .zip(&window.held)
        .filter(|(_, reason)| reason.is_none())
        .map(|(event, _)| event.clone())
        .collect();
    if q.filters.applet.as_ref().is_none_or(|read| !read.events) {
        result.extend(wants_act_ids::napplet_filters(
            store,
            &visible,
            q.source != Source::Thread,
        ));
    }
    result.extend(engine::visibility::deletion_filter(
        store,
        v,
        &window.events,
        &window.held,
    ));
    let references = engine::acts::reference_rows(store, &visible);
    let counted = if engine::acts::activity(q) {
        references.clone()
    } else {
        visible
            .iter()
            .filter(|event| !engine::acts::is_act(event.kind))
            .cloned()
            .collect()
    };
    // The terminal note and visible act IDs have independent count streams.
    for events in counted.chunks(120) {
        let messages = events.iter().filter(|e| e.kind == 42).count();
        let kinds = match messages {
            0 => crate::kinds::NOTE_COUNTS,
            all if all == events.len() => crate::kinds::CHANNEL_COUNTS,
            _ => crate::kinds::MIXED_COUNTS,
        };
        let mut f = NostrFilter {
            kinds: Some(kinds.to_vec()),
            limit: Some(200),
            ..Default::default()
        };
        f.tags
            .insert("e".into(), events.iter().map(|e| e.id.clone()).collect());
        let mut ecash = f.clone();
        ecash.kinds = Some(vec![9321]);
        result.push(f);
        result.push(ecash);
    }
    let act_ids = wants_act_ids::visible_act_ids(store, v, private, &visible);
    if q.filters.applet.as_ref().is_some_and(|read| read.events) && !act_ids.is_empty() {
        result.push(NostrFilter {
            kinds: Some(vec![5]),
            tags: [("e".into(), act_ids.iter().take(120).cloned().collect())]
                .into_iter()
                .collect(),
            limit: Some(200),
            ..Default::default()
        });
    }
    if !act_ids.is_empty() {
        let mut f = NostrFilter {
            kinds: Some(vec![6, 7, 16]),
            limit: Some(200),
            ..Default::default()
        };
        f.tags
            .insert("e".into(), act_ids.into_iter().take(120).collect());
        result.push(f);
    }
    if q.source == Source::Profile
        && let Some(p) = &q.target
    {
        if !q.filters.relay_hints.is_empty() && !network.metadata_fresh(store, p, 0, now) {
            result.push(NostrFilter {
                kinds: Some(vec![0]),
                authors: Some(vec![p.clone()]),
                limit: Some(1),
                ..Default::default()
            });
        }
        if query::profile_posts(q) {
            result.push(engine::pins::filter(p));
        }
        result.push(NostrFilter {
            kinds: Some(vec![3]),
            tags: [("p".into(), vec![p.clone()])].into(),
            limit: Some(200),
            ..Default::default()
        });
        result.push(NostrFilter {
            authors: Some(vec![p.clone()]),
            kinds: Some(vec![1]),
            limit: Some(200),
            ..Default::default()
        });
        if !network.metadata_fresh(store, p, 3, now) {
            result.push(NostrFilter {
                authors: Some(vec![p.clone()]),
                kinds: Some(vec![3]),
                limit: Some(1),
                ..Default::default()
            });
        }
    }
    let nearby = v.near_refs.as_deref();
    let prefetch = crate::prefetch::collect_window_near(&references, store, nearby, |id| {
        network.reference_lookup(id) == engine::reference_lookup::State::Loading
    });
    let mut ids = prefetch.notes;
    event_context::extend_missing(&mut ids, store, q, private, &visible, network, nearby);
    ids.extend(
        visible
            .iter()
            .filter(|event| engine::acts::is_act(event.kind))
            .filter_map(|event| engine::acts::resolve(store, event).missing)
            .take(120),
    );
    // A separate 120-target budget preserves visible reference capacity.
    ids.extend(engine::windows::projection::targets(
        &window.events,
        &window.held,
        store,
    ));
    if q.source == Source::Bookmarks
        && let Some(list) = q
            .account
            .as_deref()
            .and_then(|a| store.replaceable(a, 10003))
    {
        ids.extend(
            engine::settings::list_tags(&list, private)
                .into_iter()
                .filter(|t| t.first().is_some_and(|k| k == "e"))
                .filter_map(|t| t.get(1).cloned())
                .filter(|id| lava89_protocol::is_event_id(id) && store.get(id).is_none()),
        );
    }
    if q.source == Source::Pins {
        ids.extend(
            engine::pins::ids(store, q.target.as_deref())
                .into_iter()
                .filter(|id| {
                    store.lease(id).is_none()
                        && !store.verified_deleted(id)
                        && !store.verified_expired(id)
                }),
        );
    }
    ids.sort();
    ids.dedup();
    for chunk in ids.chunks(120) {
        result.push(NostrFilter {
            ids: Some(chunk.to_vec()),
            limit: Some(120),
            ..Default::default()
        });
    }
    ViewWants {
        filters: result,
        addresses: prefetch.addresses,
        hints: prefetch.hints,
        polls: engine::polls::among(&references),
        following_authors: engine::public_reads::following(store, private, q)
            .then(|| engine::hydration::view_authors(store, v, private, &visible)),
    }
}

#[cfg(test)]
#[path = "profile_cache_wants_test.rs"]
mod profile_cache_tests;
