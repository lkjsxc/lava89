//! Mixed timeline ordinals, edges and windows share one resident ordering.
//! Only visible notes and the possible own-head decision need note bodies.
use super::{
    Query, Session,
    sources_place::{self, Placed},
};
use crate::engine::{Engine, even_history, query, time_window::Order};
use serde_json::{Value, json};

impl Session {
    pub(super) fn mixed_rows(
        &self,
        sub: &str,
        e: &Engine,
        q: &Query,
        horizon: Option<u64>,
        windowed: bool,
    ) -> (Vec<Value>, Placed) {
        let mut placed = Placed::new();
        let Some(converted) = q.convert() else {
            return (vec![], placed);
        };
        let bounded = even_history::bounded_query(&converted, horizon);
        let ordinary = sources_place::ordinary_ids(&converted, e);
        let mut out: Vec<_> = query::events_with_placement(&e.store, &bounded, &e.private_lists)
            .into_iter()
            .filter(|(event, _)| {
                crate::kinds::policy(event.kind).openable && ordinary.contains(&event.id)
            })
            .map(|(event, at)| {
                placed.insert(event.id.clone(), at.saturating_mul(1000));
                json!({"kind":"note","key":event.id,"id":event.id,"at":event.created_at.saturating_mul(1000)})
            })
            .collect();
        let news = sources_place::merge_news(&mut out, q, e, horizon, &placed);
        sources_place::retain_members(&mut out, horizon, &placed);
        if !windowed {
            // Freshness inspects only the first row. Use the projected ownership
            // for the account's own head so a covered note stays covered.
            if let Some(first) = out.first_mut().filter(|r| r["kind"] == "note")
                && q.source == "home"
                && let Some(event) = first["id"].as_str().and_then(|id| e.store.lease(id))
                && Some(event.pubkey_hex().as_str()) == q.account.as_deref()
            {
                first["mine"] = self.project_event(sub, e, &converted, &event.materialize(), None)
                    ["mine"]
                    .take();
            }
            return (out, placed);
        }
        let (start, end) = self.source_range(sub, e, &out);
        // The ordinary reposts that placed each note also name it.
        let mut plain = bounded.clone().into_owned();
        plain.filters.notifications = None;
        let order = Order::new(&e.store, &plain, &e.private_lists);
        let mut out: Vec<_> = out
            .into_iter()
            .skip(start)
            .take(end.saturating_sub(start))
            .filter_map(|row| {
                if row["kind"] != "note" {
                    return Some(row);
                }
                let event = e.store.get(row["id"].as_str()?)?;
                Some(self.project_placed(sub, e, &converted, &order, &event))
            })
            .collect();
        sources_place::settle_details(&mut out, q, e);
        sources_place::project_news(&mut out, q, e, &news);
        (out, placed)
    }
}
