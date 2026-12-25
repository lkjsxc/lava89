use super::{Selection, projection};
use crate::engine::{View, global, network, protocol::Source, rich, settings};
use crate::store::{Event, Store};

/// The row a window is placed by: the loaded tail it follows the head through, or its anchor.
pub(in crate::engine) fn sought(v: &View) -> Option<&str> {
    v.head_through.as_deref().or(v.anchor.as_deref())
}

/// `seat` is where the sought row is. `total` is read only when it is not among the rows.
pub(in crate::engine) fn plan(
    store: &Store,
    v: &View,
    seat: Option<usize>,
    total: usize,
    unavailable: impl Fn(usize) -> bool,
) -> (usize, usize) {
    if v.head_through.is_some() {
        let through = seat.map_or(0, |at| at + 1);
        return (0, through.max(v.after + 1).min(super::HEAD_ROWS));
    }
    let at = v
        .anchor
        .as_ref()
        .and_then(|id| {
            seat.or_else(|| {
                crate::engine::even_history::holds_anchor(store, v, id).then_some(total)
            })
        })
        .unwrap_or(0);
    let mut start = at;
    let mut above = 0;
    while start > 0 && above < v.before {
        start -= 1;
        if !unavailable(start) {
            above += 1;
        }
    }
    // Keep adjacent invisible targets owned when the first note is anchored.
    while start > 0 && unavailable(start - 1) {
        start -= 1;
    }
    (start, above.saturating_add(v.after).saturating_add(1))
}

/// Refill from raw rows so every retained anchor can reach older cached notes.
/// Hydration and history use this same raw span, including withheld authors.
pub(in crate::engine) fn selection(
    store: &Store,
    _network: &network::Network,
    v: &View,
    enabled: bool,
    events: &[Event],
    private: &settings::PrivateLists,
) -> Selection {
    if let Some(pivot) = &v.time_window {
        return crate::engine::time_window::select(store, v, pivot.at, events, private);
    }
    let seat = sought(v).and_then(|id| {
        events
            .iter()
            .position(|e| rich::anchored(store, e, id, &v.query))
    });
    let (start, quota) = plan(store, v, seat, events.len(), |i| {
        projection::unavailable(store, &v.query, &events[i], private)
    });
    let held = if enabled && v.query.account.is_none() && v.query.source == Source::Global {
        global::classify_window(
            &events[start..],
            |e| projection::unavailable(store, &v.query, e, private),
            |e| crate::engine::visibility::reason(store, &v.query, e, private),
            quota,
        )
    } else {
        classify(&events[start..], quota, |event| {
            reason(store, v, event, private)
        })
    };
    Selection {
        raw: start..start + held.len(),
        held,
        quota,
    }
}

pub(in crate::engine) fn reason(
    store: &Store,
    v: &View,
    event: &Event,
    private: &settings::PrivateLists,
) -> Option<global::Held> {
    // Person membership is independent of contact-list payloads and note mutes.
    if !crate::engine::acts::notification_visible(store, &v.query, event) {
        return Some(global::Held::NoRow);
    }
    if matches!(
        v.query.source,
        Source::Followers | Source::Following | Source::Mutes | Source::List
    ) {
        return None;
    }
    let reason = crate::engine::visibility::reason(store, &v.query, event, private);
    if projection::unavailable(store, &v.query, event, private) {
        return Some(if reason.is_some() {
            global::Held::NoRow
        } else {
            global::Held::UnavailableRepost
        });
    }
    reason.map(global::Held::Hidden)
}

/// Takes one event past the filled quota at most.
pub(in crate::engine) fn classify<T>(
    events: impl IntoIterator<Item = T>,
    quota: usize,
    mut reason: impl FnMut(T) -> Option<global::Held>,
) -> Vec<Option<global::Held>> {
    let mut visible = 0;
    events
        .into_iter()
        .scan((), |_, event| {
            if visible >= quota {
                return None;
            }
            let held = reason(event);
            visible += usize::from(global::has_slot(held));
            Some(held)
        })
        .collect()
}
