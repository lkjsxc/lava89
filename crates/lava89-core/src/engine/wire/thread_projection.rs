//! Thread membership and paging are cheap; only project the bodies of visible window rows.
use super::{
    Session,
    sources_place::{self, Placed},
};
use crate::{
    engine::{Engine, query, thread},
    store::Event,
};
use serde_json::{Value, json};

impl Session {
    fn thread_events(&self, sub: &str, e: &Engine) -> Vec<(Event, u64)> {
        let Some(q) = self.queries.get(sub).and_then(|q| q.convert()) else {
            return vec![];
        };
        let horizon = self.history_horizon(sub, e);
        let bounded = crate::engine::even_history::bounded_query(&q, horizon);
        query::events_with_placement(&e.store, &bounded)
            .into_iter()
            .filter(|(event, at)| {
                crate::kinds::policy(event.kind).openable
                    && horizon.is_none_or(|floor| *at >= floor)
            })
            .collect()
    }

    pub(super) fn source_keys(&self, sub: &str, e: &Engine) -> Vec<Value> {
        if self.queries.get(sub).is_some_and(|q| q.source == "thread") {
            self.thread_events(sub, e)
                .iter()
                .map(|(event, _)| json!({"key": event.id, "kind": "note"}))
                .collect()
        } else {
            self.project_source(sub, e, false)
        }
    }

    pub(super) fn thread_rows(
        &self,
        sub: &str,
        e: &Engine,
        windowed: bool,
    ) -> (Vec<Value>, Placed) {
        let mut placed = Placed::new();
        let Some(q) = self.queries.get(sub) else {
            return (vec![], placed);
        };
        let Some(converted) = q.convert() else {
            return (vec![], placed);
        };
        let store = &e.store;
        let positions = converted
            .target
            .as_deref()
            .and_then(|target| thread::focus(store, target))
            .map_or_else(Default::default, |id| thread::positions(store, &id));
        let events = self.thread_events(sub, e);
        let (start, end) = if windowed {
            let keys: Vec<_> = events
                .iter()
                .map(|(event, _)| json!({"key":event.id}))
                .collect();
            self.source_range(sub, e, &keys)
        } else {
            (0, events.len())
        };
        let end = end.min(events.len());
        let mut out: Vec<_> = events[start.min(end)..end]
            .iter()
            .filter_map(|(event, at)| {
                let (role, depth) = positions.get(&event.id)?;
                placed.insert(event.id.clone(), at.saturating_mul(1000));
                let mut value = self.project_event(sub, e, &converted, event, None);
                value["thread"] = json!({"role":role,"depth":depth});
                if let Some(parent) = thread::parent(store, event) {
                    if event.kind == crate::comments::KIND && store.lease(&parent).is_none() {
                        value["thread"]["gap"] = json!(if store.verified_deleted(&parent) {
                            "deleted"
                        } else if store.verified_expired(&parent) {
                            "expired"
                        } else {
                            "unresolved"
                        });
                    }
                    value["thread"]["parent"] = json!(parent);
                }
                Some(value)
            })
            .collect();
        sources_place::settle_rows(&mut out, q, e, self.history_horizon(sub, e), &placed);
        (out, placed)
    }
}
