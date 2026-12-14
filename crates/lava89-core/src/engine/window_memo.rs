//! The window a view last selected, kept for read plans and history refill. A plan used to
//! query every stored event again for each view (two or three times) just to find the window
//! the reader sees, and history refill did it again every turn, so the cost grew with the store
//! and an app open for a while spent most of its Worker time there. A window holds while the
//! store and the view's shape are unchanged. At most one per view, bounded by its row window.
use super::windows::Selection;
use super::{View, global::Held, protocol::Query};
use crate::store::{Event, Store};
use std::rc::Rc;

/// What decides which rows a view shows, besides the store.
#[derive(PartialEq)]
struct Shape {
    query: Query,
    anchor: Option<String>,
    head_through: Option<String>,
    before: usize,
    after: usize,
    history_horizon: Option<u64>,
    time_window: Option<(u64, u64)>,
}

impl Shape {
    fn of(v: &View) -> Self {
        Self {
            query: v.query.clone(),
            anchor: v.anchor.clone(),
            head_through: v.head_through.clone(),
            before: v.before,
            after: v.after,
            history_horizon: v.history_horizon,
            time_window: v.time_window.as_ref().map(|p| (p.at, p.newer_until)),
        }
    }
}

pub(super) struct Window {
    shape: Shape,
    /// The store revision this window was selected at.
    revision: u64,
    /// The selected rows in order, and why each is held back (if it is).
    pub events: Vec<Event>,
    pub held: Vec<Option<Held>>,
    /// How many rows the view's query matches in the store, and where the window ends in them.
    pub total: usize,
    pub end: usize,
    pub quota: usize,
    /// Where the anchor sits among all matching rows, kept only when the window reaches the end
    /// of what is stored (the one case history refill asks for it).
    pub anchor_at: Option<usize>,
}

impl Window {
    /// The window selected from all of `events`, the rows `v`'s query matches in `store`.
    pub(super) fn new(store: &Store, v: &View, events: &[Event], selected: &Selection) -> Rc<Self> {
        let end = selected.raw.end;
        let anchor_at = (end == events.len()).then(|| {
            v.anchor
                .as_ref()
                .and_then(|id| {
                    events
                        .iter()
                        .position(|e| super::rich::anchored(store, e, id, &v.query))
                })
                .unwrap_or(0)
        });
        Rc::new(Self {
            shape: Shape::of(v),
            revision: store.revision(),
            events: events[selected.raw.clone()].to_vec(),
            held: selected.held.clone(),
            total: events.len(),
            end,
            quota: selected.quota,
            anchor_at,
        })
    }

    /// Whether `next` shows other rows, or holds them back differently.
    pub(super) fn moved(&self, next: &Self) -> bool {
        self.held != next.held
            || self
                .events
                .iter()
                .map(|e| &e.id)
                .ne(next.events.iter().map(|e| &e.id))
    }

    /// Whether `next` reads its rows' reposters under another history bound.
    pub(super) fn rescoped(&self, next: &Self) -> bool {
        self.shape.history_horizon != next.shape.history_horizon
    }
}

/// The view's kept window while it still holds, otherwise a freshly selected one.
pub(super) fn current(
    store: &Store,
    network: &super::network::Network,
    v: &View,
    enabled: bool,
    private: &super::settings::PrivateLists,
) -> Rc<Window> {
    if let Some(w) = &v.window
        && w.revision == store.revision()
        && w.shape == Shape::of(v)
    {
        return w.clone();
    }
    let events = super::time_window::events(store, v, private);
    let selected = super::windows::selection(store, network, v, enabled, &events, private);
    Window::new(store, v, &events, &selected)
}
