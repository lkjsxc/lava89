//! Retry and progress use the same logical note and overlay pages as refill.
use super::{
    Engine, View, history::notification_filter, network::Network, protocol::Source, query,
};
use crate::store::Store;
use lava89_protocol::NostrFilter;

fn active(store: &Store, v: &View) -> impl Iterator<Item = NostrFilter> {
    let notes = v
        .history
        .clone()
        .unwrap_or_else(|| query::filter(store, &v.query));
    let overlay = v
        .notification_history
        .clone()
        .or_else(|| notification_filter(store, &v.query));
    std::iter::once(notes).chain(overlay)
}

pub(super) fn home_stalled(network: &Network, store: &Store, v: &View, sub: &str) -> bool {
    !network.verifying && active(store, v).all(|page| network.history_page_stalled(sub, &page))
}

impl Engine {
    pub(super) fn retry_home_history(&mut self, sub: &str, now: u64) {
        let Some(v) = self
            .views
            .get(sub)
            .filter(|v| v.visible && v.query.source == Source::Home && v.time_window.is_none())
        else {
            return;
        };
        for page in active(&self.store, v) {
            self.network.retry_history_page(sub, &page, now);
        }
        self.advance_history(sub);
        self.replan(now);
    }
}
