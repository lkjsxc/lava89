//! Note rows a projected source builds from events. A placed feed (relay, channel, mixed)
//! names reposters from its Order, as a native window does; context rows name every one.
use super::Session;
use crate::engine::{
    Engine,
    protocol::Query,
    rows,
    time_window::Order,
    visibility::{self, Reason},
};
use lava89_protocol::NostrEvent;
use serde_json::Value;

/// Which reposters a projected row names, including once revealed.
#[derive(Clone, Copy)]
pub(super) enum Naming<'a> {
    /// Context rows (thread, bookmarks, pins, acts): every retained reposter.
    Context,
    /// A projected feed's own selection Order (history bound, source policy).
    Placed(&'a Order<'a>),
    /// A native window: the engine view's Order (Order::for_view).
    Native,
}

impl Session {
    /// A note shown as context (thread, bookmarks, pins, acts): every retained reposter.
    pub(super) fn project_event(
        &self,
        sub: &str,
        engine: &Engine,
        query: &Query,
        event: &NostrEvent,
        extra: Option<Reason>,
    ) -> Value {
        let reason = extra
            .or_else(|| visibility::reason(&engine.store, query, event, &engine.private_lists));
        let model = if let Some(reason) = reason {
            visibility::covered_row(&engine.store, event, reason)
        } else {
            rows::row_with_query(&engine.store, event, query, 0, &engine.private_lists)
        };
        self.project_note(sub, engine, &model, Naming::Context)
    }

    /// A note a projected feed placed (relay, mixed): named from `order`, the same reposts
    /// its selection admitted, exactly as a native window names it.
    pub(super) fn project_placed(
        &self,
        sub: &str,
        engine: &Engine,
        query: &Query,
        order: &Order,
        event: &NostrEvent,
    ) -> Value {
        let model = match visibility::reason(&engine.store, query, event, &engine.private_lists) {
            Some(reason) => visibility::covered_row(&engine.store, event, reason),
            None => order.row(event),
        };
        self.project_note(sub, engine, &model, Naming::Placed(order))
    }
}
