//! When read plans and view redraws run: at once for a reader's command, spaced out otherwise.
use super::super::Engine;
/// Spacing of plans nobody is waiting on (see `set_background`).
const BACKGROUND_REPLAN_MS: u64 = 2000;
/// One ordinary background turn. Keep automatic plans apart from redraws
/// without starving them on sparse ticks or when a tab is throttled.
const BACKGROUND_TURN_MS: u64 = 250;
/// Longest a plan waits for a signed post to be written to a relay.
const SEND_FIRST_MS: u64 = 3000;
/// Spacing of the renders new events cause, so a burst of arrivals is shown in one batch.
const FLUSH_MS: u64 = 75;
/// How often views redraw while nobody is engaged with the page (see `Engine::set_background`).
/// Every arrival marks every view dirty and a redraw selects the view's rows from the whole
/// store and settles every row it shows again, so at the reader's 75 ms a busy follow stream
/// kept the Worker busy most of the time once the store had grown, and a Send waited behind it.
/// New rows in a feed wait under its new-posts count anyway; a reader's command redraws at once.
const BACKGROUND_FLUSH_MS: u64 = 1000;

impl Engine {
    /// The host reports whether a reader's command arrived recently. Without one, plans
    /// that only timers, relay answers or new events ask for are at least
    /// BACKGROUND_REPLAN_MS apart; a command still plans at once.
    pub fn set_background(&mut self, background: bool) {
        self.pace.background = background;
    }

    /// Relay answers gathered since the last turn and this turn's new events share one
    /// plan. Returns whether a relay answered.
    pub(in crate::engine) fn plan_answers(&mut self, now: u64, revision: u64) -> bool {
        let answered = std::mem::take(&mut self.network.profiles_changed);
        self.pace.due |=
            self.reconcile_local_reads(now) || self.store.revision() != revision || answered;
        self.plan_when_due(now);
        answered
    }

    /// Only a change the network tick itself made needs a second plan in one turn.
    /// A post's delivery never waits for the background pace.
    pub(in crate::engine) fn plan_changes(&mut self, now: u64) -> bool {
        let delivery_changed = self.network.update_note_connection_phases(now)
            || self.network.publications.len() != self.pending_publications;
        self.pending_publications = self.network.publications.len();
        let changed = std::mem::take(&mut self.network.profiles_changed) || delivery_changed;
        self.pace.due |= changed;
        if delivery_changed {
            self.replan(now);
        } else {
            self.plan_when_due(now);
        }
        changed
    }

    pub(in crate::engine) fn flush_due(&self, now: u64) -> bool {
        let every = if self.pace.background {
            BACKGROUND_FLUSH_MS
        } else {
            FLUSH_MS
        };
        now.saturating_sub(self.last_flush) >= every
    }

    /// When the same arrivals dirty both feeds, keep Home and its first
    /// preview on time. Global stays dirty for the next background turn.
    /// No view IDs survive the turn. Recheck visibility when drawing.
    pub(in crate::engine) fn global_draw_due(&mut self, now: u64, flush: bool) -> bool {
        let pending = self.pace.global_pending;
        if pending
            && !flush
            && self.pace.background
            && now.saturating_sub(self.last_flush) < BACKGROUND_TURN_MS
        {
            return false;
        }
        let dirty = |source| {
            self.views
                .values()
                .any(|v| v.visible && v.dirty && v.query.source == source)
        };
        use crate::engine::protocol::Source;
        self.pace.global_pending = flush
            && !pending
            && self.pace.background
            && dirty(Source::Home)
            && dirty(Source::Global);
        (flush || pending) && !self.pace.global_pending
    }

    fn plan_when_due(&mut self, now: u64) {
        if !self.pace.due {
            return;
        }
        if self.pace.background && !self.pace.prompt {
            let elapsed = now.saturating_sub(self.pace.last);
            if elapsed < BACKGROUND_REPLAN_MS {
                return;
            }
            // Yield one turn to a redraw, or two when the next one is
            // reserved for Global. Elapsed time bounds both waits even
            // if verification wakes us again or the host skips a turn.
            let yield_ms = if self.pace.global_pending {
                2 * BACKGROUND_TURN_MS
            } else if self.flush_due(now)
                || now.saturating_sub(self.last_flush) < BACKGROUND_TURN_MS
            {
                BACKGROUND_TURN_MS
            } else {
                0
            };
            if elapsed < BACKGROUND_REPLAN_MS + yield_ms && self.views.values().any(|v| v.visible) {
                return;
            }
        }
        // A read plan can take a second or more once many authors are open, and the Worker
        // does nothing else meanwhile. While a post or reaction the reader just signed has not
        // been written to any relay yet (its outbox entry is still being saved, or its sockets
        // are opening), plans stand aside, for a few seconds at most. That includes the plan
        // the Send itself asked for: what the reader is waiting on then is the post.
        if self.network.unwritten_publication() {
            let since = *self.pace.held_for_send.get_or_insert(now);
            if now.saturating_sub(since) < SEND_FIRST_MS {
                return;
            }
        } else {
            self.pace.held_for_send = None;
        }
        // The plan selects current windows itself. Leave drawing to the flush
        // after relay answers and history changes have been applied.
        self.replan(now);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::protocol::{Input, Query, Source};

    #[test]
    fn automatic_plan_yields_to_a_redraw_once_but_commands_do_not_wait() {
        let mut engine = Engine::new();
        let now = 1_800_000_000_000;
        engine.input(
            Input::Open {
                sub: "feed".into(),
                query: Query {
                    source: Source::Global,
                    ..Default::default()
                },
            },
            now,
        );
        engine.set_background(true);
        engine.tick(now);
        let due = now + BACKGROUND_REPLAN_MS;
        engine.network.profiles_changed = true;
        engine.tick(due);
        assert!(engine.pace.due);
        assert_eq!(engine.last_flush, due);
        assert_eq!(engine.pace.last, now);
        engine.tick(due + 4);
        assert_eq!(engine.pace.last, now);
        let resumed = due + BACKGROUND_TURN_MS;
        engine.tick(resumed);
        assert_eq!(engine.pace.last, resumed);

        // The second turn belongs to Global when both feeds were dirty.
        let next = resumed + BACKGROUND_REPLAN_MS;
        engine.network.profiles_changed = true;
        engine.tick(next);
        engine.pace.global_pending = true;
        engine.tick(next + BACKGROUND_TURN_MS);
        assert_eq!(engine.pace.last, resumed);
        assert!(!engine.pace.global_pending);
        let resumed = next + 2 * BACKGROUND_TURN_MS;
        engine.tick(resumed);
        assert_eq!(engine.pace.last, resumed);

        // Even if throttling allows turns only at redraw time, a plan runs.
        let late = resumed + BACKGROUND_REPLAN_MS + BACKGROUND_FLUSH_MS;
        engine.network.profiles_changed = true;
        engine.tick(late);
        assert_eq!(engine.pace.last, late);
        engine.defer_plans(Some(true));
        engine.replan(late + 1);
        engine.defer_plans(None);
        engine.tick(late + 2);
        assert_eq!(engine.pace.last, late + 2);
    }
}
