//! Chronological windows only. Borrow direct notes until their slot is needed.
//! Wrappers still use the ordinary predicates and retain the exact collapsed event.
use super::{
    PrivateLists, Selection, View, Window,
    proof::{Proof, Scope},
    windows,
};
use crate::{
    engine::{
        even_history,
        protocol::{Query, Source},
        query, rich,
        time_window::Order,
    },
    kinds::policy,
    store::{
        Event, Store,
        compact::{CompactEvent, Id, decode_id},
    },
};
use lava89_protocol::NostrFilter;
use std::{cell::OnceCell, collections::HashSet, rc::Rc};

/// Rows counted past the window: enough to know whether prefetch still has its buffer,
/// and so also whether anything follows at all.
pub(super) const LOOKAHEAD: usize = crate::engine::nearby::PREFETCH_BUFFER_ROWS + 1;

#[derive(Clone)]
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
    if !eligible(v, enabled) {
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
    let mut feed = Feed {
        store,
        v,
        private,
        scope: Scope::new(&f, v.anchor.as_deref()),
        // Both indexes descend by (created_at, binary ID), identical to sorting
        // fixed-width lowercase hex. Keep the first *shown* ID in that order.
        source: store.feed_candidates_since(&coarse, f.since),
        q: &q,
        f: &f,
        authors: &authors,
        order: OnceCell::new(),
        seen: HashSet::new(),
        rows: Vec::new(),
    };
    let seat = windows::selection::sought(v).and_then(|key| feed.position(key));
    // A sought row that was not found has walked the whole feed, so the count is complete.
    let (start, quota) =
        windows::selection::plan(store, v, seat, feed.rows.len(), |i| feed.unavailable(i));
    let mut above = (0..start).filter(|&i| !feed.unavailable(i));
    let fresh = above.next().map_or((0, false), |i| {
        let own = q.source == Source::Home
            && match &feed.rows[i] {
                Candidate::Direct(e) => {
                    e.kind == 1
                        && q.account.as_deref().and_then(decode_id).as_ref() == Some(e.pubkey())
                }
                Candidate::Shown(e) => e.kind == 1 && q.account.as_ref() == Some(&e.pubkey),
            };
        (1 + above.count(), own)
    });
    let mut selected = Vec::new();
    let mut next = start..;
    let rows = std::iter::from_fn(|| next.next().and_then(|i| feed.row(i).cloned()));
    let held = windows::selection::classify(rows, quota, |candidate| {
        let event = candidate.decode();
        let held = windows::reason(store, v, &event, private);
        selected.push(event);
        held
    });
    let end = start + held.len();
    feed.row(end + LOOKAHEAD - 1);
    let total = feed.rows.len().min(end + LOOKAHEAD);
    let selection = Selection {
        raw: start..end,
        held,
        quota,
    };
    Some(Window::new(
        Proof::new(store, enabled, private, feed.scope.take()),
        v,
        selected,
        selection,
        total,
        |key| feed.held_position(key),
        fresh,
    ))
}

/// The view's rows, newest first, walked no further than they are asked for: a window near
/// the head costs what it shows and not what is stored.
struct Feed<'a, I> {
    store: &'a Store,
    v: &'a View,
    private: &'a PrivateLists,
    q: &'a Query,
    f: &'a NostrFilter,
    authors: &'a Option<Vec<String>>,
    source: I,
    order: OnceCell<Order<'a>>,
    /// Covers every wrapper walked. One not walked only places a row past the lookahead.
    scope: Option<Scope>,
    seen: HashSet<Id>,
    rows: Vec<Candidate<'a>>,
}

impl<'a, I: Iterator<Item = &'a CompactEvent>> Feed<'a, I> {
    fn row(&mut self, i: usize) -> Option<&Candidate<'a>> {
        while self.rows.len() <= i {
            let raw = self.source.next()?;
            #[cfg(test)]
            super::tests::WALKED.set(super::tests::WALKED.get() + 1);
            if let Some(row) = self.admit(raw) {
                self.rows.push(row);
            }
        }
        self.rows.get(i)
    }

    /// Where `key` is, walking on until it turns up.
    fn position(&mut self, key: &str) -> Option<usize> {
        let id = decode_id(key)?;
        let mut i = 0;
        while !self.row(i)?.matches(&id) {
            i += 1;
        }
        Some(i)
    }

    fn held_position(&self, key: &str) -> Option<usize> {
        let id = decode_id(key)?;
        self.rows.iter().position(|e| e.matches(&id))
    }

    fn unavailable(&self, i: usize) -> bool {
        match &self.rows[i] {
            Candidate::Direct(_) => false,
            Candidate::Shown(e) => {
                windows::projection::unavailable(self.store, &self.v.query, e, self.private)
            }
        }
    }

    fn admit(&mut self, raw: &'a CompactEvent) -> Option<Candidate<'a>> {
        let (store, v, private) = (self.store, self.v, self.private);
        if matches!(raw.kind, 1 | 30023) {
            // The coarse filter already proved date, kind and exact full local
            // author. An explicit rich author restriction also applies to Home.
            // Both direct time and every placing repost satisfy bounded since.
            return (policy(raw.kind).openable
                && self
                    .authors
                    .as_ref()
                    .is_none_or(|a| a.contains(&raw.pubkey_hex()))
                && self.seen.insert(*raw.id()))
            .then_some(Candidate::Direct(raw));
        }
        let e = raw.materialize();
        // Watch even rejected, deduplicated and off-window wrappers.
        // A missing target can arrive outside the source author set.
        if e.kind != 6 {
            self.scope = None;
        } else if let Some(id) = crate::engine::acts::target(&e) {
            self.scope = self.scope.take().and_then(|s| s.watch(&id));
        }
        if !query::accepts(store, self.q, &e, self.f, self.authors) {
            return None;
        }
        let shown = query::collapse_repost(store, self.q, e, private)?;
        (policy(shown.kind).openable
            && self.seen.insert(decode_id(&shown.id)?)
            && v.history_horizon.is_none_or(|at| {
                self.order
                    .get_or_init(|| Order::for_view(store, v, private))
                    .at(&shown)
                    >= at
            }))
        .then_some(Candidate::Shown(shown))
    }
}
