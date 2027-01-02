//! Historical fetches retain one page per view alongside the live head.
use super::{Engine, View, network::Network, protocol::Source, query, windows};
use crate::store::Store;

fn waiting_for_anchor(store: &Store, v: &View) -> bool {
    v.anchor
        .as_ref()
        .or(v.head_through.as_ref())
        .is_some_and(|id| super::even_history::holds_anchor(store, v, id))
}

fn paged(v: &View) -> bool {
    v.time_window.is_none()
        && matches!(
            v.query.source,
            Source::Thread
                | Source::Followers
                | Source::Channel
                | Source::Stream
                | Source::Global
                | Source::Home
                | Source::TheirHome
                | Source::Profile
                | Source::Search
                | Source::Hashtag
                | Source::Custom
                | Source::Relay
                | Source::Notifications
        )
}
pub(super) fn notification_filter(
    store: &Store,
    q: &super::Query,
) -> Option<lava89_protocol::NostrFilter> {
    if query::followed_articles(q)
        || q.account.is_none()
        || q.filters.notifications != Some(true)
        || !matches!(q.source, Source::Home | Source::Global | Source::TheirHome)
    {
        return None;
    }
    let mut news = q.clone();
    news.source = Source::Notifications;
    Some(query::filter(store, &news))
}
/// A short relay page can finish network work while a truncated durable restore
/// still leaves rows outside the merged view's admitted chronology.
pub(super) fn known_end(network: &Network, store: &Store, v: &View, complete_cache: bool) -> bool {
    let bounded = v
        .history_horizon
        .is_some_and(|edge| edge > v.query.filters.since.unwrap_or(0));
    (!bounded
        || complete_cache
            && store.evictions() == 0
            && (v.query.source != Source::Home || v.history_end_proved))
        && exhausted(network, store, v)
}

pub(super) fn exhausted(network: &Network, store: &Store, v: &View) -> bool {
    if v.time_window.is_some() {
        return false;
    }
    if query::followed_articles(&v.query)
        && v.query
            .account
            .as_deref()
            .and_then(|account| store.follow_keys(account))
            .is_some_and(|authors| {
                authors
                    .iter()
                    .all(|author| Some(author.as_str()) == v.query.account.as_deref())
            })
    {
        return true;
    }
    if v.query.source == Source::Custom {
        return super::custom_feed::runtime::exhausted(network, store, v);
    }
    query::signed_out(&v.query)
        || !paged(v)
        || (store
            .eviction_gap(&query::filter(store, &v.query))
            .is_none()
            && !network.verifying
            && network.page_exhausted(
                v.history
                    .as_ref()
                    .unwrap_or(&query::filter(store, &v.query)),
            )
            && notification_filter(store, &v.query).is_none_or(|f| {
                network.page_exhausted(v.notification_history.as_ref().unwrap_or(&f))
            }))
}
impl Engine {
    pub(super) fn advance_history(&mut self, sub: &str) -> bool {
        if self.network.verifying {
            return false;
        }
        let Some(v) = self.views.get_mut(sub) else {
            return false;
        };
        if !v.visible
            || !paged(v)
            || exhausted(&self.network, &self.store, v)
            || (v.query.source == Source::Thread
                && v.query
                    .target
                    .as_deref()
                    .and_then(super::thread::address)
                    .is_some())
        {
            return false;
        }
        if !waiting_for_anchor(&self.store, v) && {
            let window = super::window_memo::current(
                &self.store,
                &self.network,
                v,
                self.signed_out_global_filter,
                &self.private_lists,
            );
            window.end < window.total
        } {
            return false;
        }
        if v.query.source == Source::Custom {
            return super::custom_feed::runtime::advance(&self.network, &self.store, v);
        }
        let mut changed = false;
        if let Some(mut head) = notification_filter(&self.store, &v.query) {
            let active = v.notification_history.as_ref().unwrap_or(&head);
            if self.network.page_finished(active)
                && !self.network.page_exhausted(active)
                && let Some(until) = self.network.page_cursor(active)
            {
                head.until = Some(until);
                if v.notification_history.as_ref() != Some(&head) {
                    v.notification_history = Some(head);
                    changed = true;
                }
            }
        }
        let head = query::filter(&self.store, &v.query);
        let active = v.history.as_ref().unwrap_or(&head);
        if !self.network.page_finished(active) || self.network.page_exhausted(active) {
            return changed;
        }
        let Some(until) = self.network.page_cursor(active).or_else(|| {
            super::time_window::events(&self.store, v, &self.private_lists)
                .last()
                .map(|e| e.created_at)
        }) else {
            return changed;
        };
        let mut page = head;
        // Inclusive boundary avoids silently dropping tied timestamps. A full,
        // nonadvancing page remains unknown rather than claiming exhaustion.
        page.until = Some(until);
        if v.history.as_ref() == Some(&page) {
            return changed;
        }
        v.history = Some(page);
        true
    }
}

impl Engine {
    /// Refill incomplete windows after EOSE, including inclusive timestamp overlap.
    pub(super) fn refill_history(&mut self, now: u64) {
        if self.network.verifying {
            return;
        }
        let subs: Vec<_> = self
            .views
            .iter()
            .filter(|(_, v)| {
                v.visible
                    && paged(v)
                    && !exhausted(&self.network, &self.store, v)
                    && (v.query.source == Source::Custom
                        || self.network.page_finished(
                            v.history
                                .as_ref()
                                .unwrap_or(&query::filter(&self.store, &v.query)),
                        ))
            })
            .filter_map(|(sub, v)| {
                // An identical next page without an overlay makes advance_history
                // a no-op, so skip selecting and materializing its rows.
                if notification_filter(&self.store, &v.query).is_none()
                    && let Some(active) = v.history.as_ref()
                    && self.network.page_finished(active)
                    && let Some(until) = self.network.page_cursor(active)
                {
                    let mut next = query::filter(&self.store, &v.query);
                    next.until = Some(until);
                    if &next == active {
                        return None;
                    }
                }
                let window = super::window_memo::current(
                    &self.store,
                    &self.network,
                    v,
                    self.signed_out_global_filter,
                    &self.private_lists,
                );
                // Set exactly when the window reaches the end of the stored rows.
                let short = window.anchor_at.is_some_and(|at| {
                    let needed = at
                        .saturating_add(v.after)
                        .saturating_add(1)
                        .min(windows::HEAD_ROWS);
                    let filtered = window.held.iter().any(Option::is_some)
                        && window
                            .held
                            .iter()
                            .filter(|h| super::global::has_slot(**h))
                            .count()
                            < window.quota;
                    window.total < needed || filtered
                });
                (waiting_for_anchor(&self.store, v) || short).then(|| sub.clone())
            })
            .collect();
        let mut changed = false;
        for sub in subs {
            changed |= self.advance_history(&sub);
        }
        if changed {
            self.replan(now);
        }
    }
}
