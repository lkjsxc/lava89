//! One view's repost rule: the same source-scoped, mute-aware reposts place a row
//! (time pivots and history bounds) and name its reposters in every window.
use crate::{
    engine::{acts, protocol::Query, query, rich, rows, settings::PrivateLists},
    store::{Event, Store},
};
use lava89_protocol::NostrFilter;
use std::borrow::Cow;

pub(in crate::engine) struct Order<'a> {
    store: &'a Store,
    /// The query the view selects with, its history bound included.
    query: Cow<'a, Query>,
    private: &'a PrivateLists,
    filter: NostrFilter,
    authors: Option<Vec<String>>,
    terms: super::super::search_terms::Plan,
    custom: Option<crate::engine::custom_feed::Plan>,
}

impl<'a> Order<'a> {
    pub(in crate::engine) fn new(
        store: &'a Store,
        query: &'a Query,
        private: &'a PrivateLists,
    ) -> Self {
        Self::bounded(store, Cow::Borrowed(query), private)
    }

    /// The rule a native view selects, places, names, holds and hydrates with: its query
    /// under the current history bound (even_history::bounded_query), never the raw query.
    pub(in crate::engine) fn for_view(
        store: &'a Store,
        view: &'a crate::engine::View,
        private: &'a PrivateLists,
    ) -> Self {
        let query = crate::engine::even_history::bounded_query(&view.query, view.history_horizon);
        Self::bounded(store, query, private)
    }

    pub(in crate::engine) fn bounded(
        store: &'a Store,
        query: Cow<'a, Query>,
        private: &'a PrivateLists,
    ) -> Self {
        Self {
            store,
            filter: query::local_filter(store, &query),
            authors: rich::authors(store, &query),
            terms: super::super::search_terms::Plan::new(store, &query),
            custom: (query.source == crate::engine::protocol::Source::Custom)
                .then(|| crate::engine::custom_feed::compile(store, &query)),
            query,
            private,
        }
    }

    fn muted(&self, event: &Event) -> bool {
        query::muted_repost(self.store, &self.query, event, self.private)
    }

    /// The reposts that could place `id` in this view: selection admits the same events.
    fn reposts<'b>(&'b self, id: &'b str) -> impl Iterator<Item = Event> + 'b {
        acts::reposts(self.store, id).filter(|event| {
            self.custom.as_ref().is_none_or(|plan| {
                plan.branches
                    .iter()
                    .any(|branch| branch.matches(self.store, event))
            }) && query::accepts(self.store, &self.query, event, &self.filter, &self.authors)
                && self.terms.matches(self.store, event)
                && !self.muted(event)
        })
    }

    fn unattributed(&self) -> bool {
        query::followed_articles(&self.query)
            || (self.query.source == crate::engine::protocol::Source::Profile
                && self.query.filters.show.as_deref() == Some("all"))
    }

    pub(in crate::engine) fn at(&self, event: &Event) -> u64 {
        if self.unattributed() || self.muted(event) {
            return event.created_at;
        }
        self.reposts(&event.id)
            .map(|repost| repost.created_at)
            .max()
            .unwrap_or(event.created_at)
    }

    /// Each actor's exact representative repost of `id` in this view, latest first.
    pub(in crate::engine) fn representatives(&self, id: &str) -> Vec<Event> {
        if self.unattributed() || self.store.get(id).is_some_and(|event| self.muted(&event)) {
            return vec![];
        }
        acts::latest_per_actor(self.reposts(id))
    }

    /// A note this view placed, named from the same reposts its selection admits. Native
    /// windows, projected source feeds (relay, mixed) and reveals all build rows here.
    pub(in crate::engine) fn row(&self, event: &lava89_protocol::NostrEvent) -> rows::Row {
        let mut row = rows::row_with_query(self.store, event, &self.query, 0, self.private);
        self.scope(&mut row);
        row
    }

    /// Names the row's reposters from this view's reposts only, each with its exact act.
    pub(in crate::engine) fn scope(&self, row: &mut rows::Row) {
        let account = self.query.account.as_deref();
        let representatives = self.representatives(&row.id);
        (row.reposts, row.reposted_at) = acts::reposters(self.store, representatives, account);
    }

    /// Reads an already named row at the time its latest in-view repost placed it.
    pub(in crate::engine) fn place(&self, row: &mut rows::Row) {
        row.window_reading_at = Some(row.reposted_at.unwrap_or(row.created_at));
    }
}
