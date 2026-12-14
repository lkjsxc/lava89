//! Chronological windows only. Borrow direct notes until their slot is needed.
//! Wrappers still use the ordinary predicates and retain the exact collapsed event.
use super::{
    PrivateLists, Selection, View, Window,
    proof::{Proof, Scope},
    windows,
};
use crate::{
    engine::{even_history, protocol::Source, query, rich, time_window::Order},
    kinds::policy,
    store::{
        Event, Store,
        compact::{CompactEvent, Id, decode_id},
    },
};
use std::{cell::OnceCell, collections::HashSet, rc::Rc};

// At most 24k candidates and 32k hash buckets (under 2 MiB of scratch
// metadata on 64-bit). Larger stores keep the decoded implementation.
const MAX_CANDIDATES: usize = 24_000;

enum Candidate<'a> {
    Direct(&'a CompactEvent),
    Shown(Event),
}

impl Candidate<'_> {
    fn decode(&self) -> Event {
        match self {
            Self::Direct(e) => e.materialize(),
            Self::Shown(e) => e.clone(),
        }
    }

    fn matches(&self, id: &Id) -> bool {
        match self {
            Self::Direct(e) => e.id() == id,
            Self::Shown(e) => decode_id(&e.id).as_ref() == Some(id),
        }
    }
}

fn eligible(v: &View, enabled: bool) -> bool {
    let q = &v.query;
    let f = &q.filters;
    matches!(q.source, Source::Home | Source::TheirHome | Source::Global)
        && !query::signed_out(q)
        && !(enabled && q.source == Source::Global && q.account.is_none())
        && v.time_window.is_none()
        && f.notifications != Some(true)
        && f.applet.is_none()
        && f.from.is_none()
        && f.replies.is_none()
        && f.media.is_none()
        && f.language.is_none()
        && f.languages.is_none()
        && f.text.is_none()
        && f.phrases.is_none()
        && f.exclude.is_none()
        && f.has.is_none()
        && f.reposts != Some(true)
}

pub(super) fn select(
    store: &Store,
    v: &View,
    enabled: bool,
    private: &PrivateLists,
) -> Option<Rc<Window>> {
    if !eligible(v, enabled) || store.len() > MAX_CANDIDATES {
        return None;
    }
    let q = even_history::bounded_query(&v.query, v.history_horizon);
    let f = query::local_filter(store, &q);
    let authors = rich::authors(store, &q);
    if f.ids.is_some()
        || !f.tags.is_empty()
        || f.search.is_some()
        || f.kinds.as_ref().is_some_and(Vec::is_empty)
        || f.authors
            .iter()
            .flatten()
            .any(|a| !lava89_protocol::is_pubkey(a))
    {
        return None;
    }
    let coarse = query::store_query(&f, store.len());
    let mut scope = Scope::new(&f, v.anchor.as_deref());
    let order = OnceCell::new();
    let mut seen = HashSet::new();
    let mut events = Vec::new();
    // Both indexes descend by (created_at, binary ID), identical to sorting
    // fixed-width lowercase hex. Keep the first *shown* ID in that order.
    for raw in store.feed_candidates_since(&coarse, f.since) {
        if matches!(raw.kind, 1 | 30023) {
            // The coarse filter already proved date, kind and exact full local
            // author. An explicit rich author restriction also applies to Home.
            // Both direct time and every placing repost satisfy bounded since.
            if policy(raw.kind).openable
                && authors
                    .as_ref()
                    .is_none_or(|a| a.contains(&raw.pubkey_hex()))
                && seen.insert(*raw.id())
            {
                events.push(Candidate::Direct(raw));
            }
        } else {
            let e = raw.materialize();
            // Watch even rejected, deduplicated and off-window wrappers.
            // A missing target can arrive outside the source author set.
            if e.kind != 6 {
                scope = None;
            } else if let Some(id) = crate::engine::acts::target(&e) {
                scope = scope.and_then(|s| s.watch(&id));
            }
            if !query::accepts(store, &q, &e, &f, &authors) {
                continue;
            }
            let Some(shown) = query::collapse_repost(store, &q, e, private) else {
                continue;
            };
            if policy(shown.kind).openable
                && seen.insert(decode_id(&shown.id)?)
                && v.history_horizon.is_none_or(|at| {
                    order
                        .get_or_init(|| Order::for_view(store, v, private))
                        .at(&shown)
                        >= at
                })
            {
                events.push(Candidate::Shown(shown));
            }
        }
    }
    let position = |key: &str| {
        let id = decode_id(key)?;
        events.iter().position(|e| e.matches(&id))
    };
    let unavailable = |i: usize| match &events[i] {
        Candidate::Direct(_) => false,
        Candidate::Shown(e) => windows::projection::unavailable(store, &v.query, e, private),
    };
    let (start, quota) = windows::selection::plan(store, v, events.len(), position, unavailable);
    let mut rows = (0..start).filter(|&i| !unavailable(i));
    let fresh = rows.next().map_or((0, false), |i| {
        let own = q.source == Source::Home
            && match &events[i] {
                Candidate::Direct(e) => {
                    e.kind == 1
                        && q.account.as_deref().and_then(decode_id).as_ref() == Some(e.pubkey())
                }
                Candidate::Shown(e) => e.kind == 1 && q.account.as_ref() == Some(&e.pubkey),
            };
        (1 + rows.count(), own)
    });
    let mut selected = Vec::new();
    let held = windows::selection::classify(&events[start..], quota, |candidate| {
        let event = candidate.decode();
        let held = windows::reason(store, v, &event, private);
        selected.push(event);
        held
    });
    let selection = Selection {
        raw: start..start + held.len(),
        held,
        quota,
    };
    Some(Window::new(
        Proof::new(store, enabled, private, scope),
        v,
        selected,
        selection,
        events.len(),
        position,
        fresh,
    ))
}
