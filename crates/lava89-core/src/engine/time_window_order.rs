//! Time pivots use the same source-scoped repost for order and row presentation.
use crate::{
    engine::{acts, protocol::Query, query, rich, rows},
    store::{Event, Store},
};
use lava89_protocol::NostrFilter;

pub(in crate::engine) struct Order<'a> {
    store: &'a Store,
    query: &'a Query,
    filter: NostrFilter,
    authors: Option<Vec<String>>,
    custom: Option<crate::engine::custom_feed::Plan>,
}

impl<'a> Order<'a> {
    pub(in crate::engine) fn new(store: &'a Store, query: &'a Query) -> Self {
        Self {
            store,
            query,
            filter: query::local_filter(store, query),
            authors: rich::authors(store, query),
            custom: (query.source == crate::engine::protocol::Source::Custom)
                .then(|| crate::engine::custom_feed::compile(store, query)),
        }
    }

    fn reposts<'b>(&'b self, id: &'b str) -> impl Iterator<Item = Event> + 'b {
        acts::reposts(self.store, id).filter(|event| {
            self.custom.as_ref().is_none_or(|plan| {
                plan.branches
                    .iter()
                    .any(|branch| branch.matches(self.store, event))
            }) && query::accepts(self.store, self.query, event, &self.filter, &self.authors)
                && !query::their_repost(self.store, self.query, event)
        })
    }

    pub(in crate::engine) fn at(&self, event: &Event) -> u64 {
        if self.query.source == crate::engine::protocol::Source::Profile
            && self.query.filters.show.as_deref() == Some("all")
        {
            return event.created_at;
        }
        if query::their_repost(self.store, self.query, event) {
            return event.created_at;
        }
        self.reposts(&event.id)
            .map(|repost| repost.created_at)
            .max()
            .unwrap_or(event.created_at)
    }

    pub(in crate::engine) fn project(&self, row: &mut rows::Row) {
        if query::followed_articles(self.query)
            || (self.query.source == crate::engine::protocol::Source::Profile
                && self.query.filters.show.as_deref() == Some("all"))
            || self
                .store
                .get(&row.id)
                .is_some_and(|event| query::their_repost(self.store, self.query, &event))
        {
            row.reposted_at = None;
            row.reposts.clear();
            row.window_reading_at = Some(row.created_at);
            return;
        }
        row.reposted_at = None;
        row.reposts = self
            .reposts(&row.id)
            .map(|repost| {
                row.reposted_at = row.reposted_at.max(Some(repost.created_at));
                rows::author_for(self.store, &repost.pubkey, self.query.account.as_deref())
            })
            .collect();
        row.reposts.sort_by(|a, b| a.pubkey.cmp(&b.pubkey));
        row.reposts.dedup_by(|a, b| a.pubkey == b.pubkey);
        row.window_reading_at = Some(row.reposted_at.unwrap_or(row.created_at));
    }
}
