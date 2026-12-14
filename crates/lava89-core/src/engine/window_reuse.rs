//! Native-row reuse only. Selection has a separate proof. Every render reports fresh
//! state, emits row diffs and settles wire-level context independently.
use super::{
    View, global,
    protocol::{Query, Source},
    query, rows,
    settings::PrivateLists,
};
use crate::store::{Event, ProjectionDependencies, Store};

pub(super) struct Memo {
    /// The view's effective scope: its query and the history bound that names reposters.
    query: Query,
    horizon: Option<u64>,
    inputs: ProjectionDependencies,
}

fn same_rows(previous: &[rows::Row], events: &[Event], held: &[Option<global::Held>]) -> bool {
    previous
        .iter()
        .map(|row| (row.id.as_str(), row.hidden_reason))
        .eq(events
            .iter()
            .zip(held.iter().copied())
            .filter(|(_, held)| global::has_slot(*held))
            .map(|(event, held)| (event.id.as_str(), held.and_then(global::Held::reason))))
}

fn reusable(
    store: &Store,
    memo: &mut Memo,
    (query, horizon): (&Query, Option<u64>),
    previous: &[rows::Row],
    events: &[Event],
    held: &[Option<global::Held>],
) -> bool {
    memo.query == *query
        && memo.horizon == horizon
        && same_rows(previous, events, held)
        && store.projection_unchanged(&mut memo.inputs)
}

pub(super) fn rows(
    store: &Store,
    view: &mut View,
    events: &[Event],
    held: &[Option<global::Held>],
    private: &PrivateLists,
    full: bool,
) -> (Vec<rows::Row>, bool) {
    let ordered = query::followed_articles(&view.query)
        || view.time_window.is_some()
        || view.query.source == Source::Custom
        || (view.query.source == Source::Profile
            && view.query.filters.show.as_deref() == Some("all"));
    // One bounded proof per ordinary visible top feed. Private/pivot/ordered
    // projections are intentionally outside the contract. No retained payloads.
    let eligible = view.visible
        && view.anchor.is_none()
        && private.is_empty()
        && !ordered
        && !events.is_empty()
        && matches!(
            view.query.source,
            Source::Home | Source::Global | Source::Notifications
        );
    if eligible
        && !full
        && view.projection.as_mut().is_some_and(|memo| {
            let scope = (&view.query, view.history_horizon);
            reusable(store, memo, scope, &view.rows, events, held)
        })
    {
        return (view.rows.clone(), true);
    }

    let project = || {
        // Every window names reposters from the reposts that can place its rows.
        let order = super::time_window::Order::for_view(store, view, private);
        events
            .iter()
            .zip(held.iter().copied())
            .filter(|(_, held)| global::has_slot(*held))
            .map(|(event, held)| {
                let hidden = held.and_then(global::Held::reason);
                let mut row = if let Some(reason) = hidden {
                    super::visibility::covered_row(store, event, reason)
                } else {
                    order.row(event)
                };
                // An unordered covered slot shows no reposters.
                if ordered {
                    // A covered slot still reads at its placing repost's time.
                    if hidden.is_some() {
                        order.scope(&mut row);
                    }
                    order.place(&mut row);
                    if (view.query.source == Source::Custom
                        || query::followed_articles(&view.query))
                        && view.time_window.is_none()
                    {
                        row.window_reading_at = None;
                    }
                }
                row
            })
            .collect()
    };
    let (items, inputs) = if eligible {
        store.capture_projection(project)
    } else {
        (project(), None)
    };
    view.projection = inputs.map(|inputs| Memo {
        query: view.query.clone(),
        horizon: view.history_horizon,
        inputs,
    });
    (items, false)
}

#[cfg(test)]
#[path = "window_reuse_test.rs"]
mod tests;
