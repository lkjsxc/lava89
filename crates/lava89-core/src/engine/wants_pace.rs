//! When read plans and view redraws run: at once for a reader's command, spaced out otherwise.
use super::super::Engine;
/// Spacing of plans nobody is waiting on (see `set_background`).
const BACKGROUND_REPLAN_MS: u64 = 2000;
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
            self.plan_in_turn(now);
        } else {
            self.plan_when_due(now);
        }
        changed
    }

    /// A plan a turn runs. Views that changed render before the plan rather than after it, so
    /// the plan reads the windows the reader is about to see instead of selecting each one from
    /// the whole store again. A background plan (one per BACKGROUND_REPLAN_MS at most) always
    /// does; other plans only when this turn's flush is due, so arrivals still render in batches.
    fn plan_in_turn(&mut self, now: u64) {
        let render_first = self.pace.background || self.flush_due(now);
        let stale: Vec<_> = self
            .views
            .iter()
            .filter(|(_, v)| render_first && v.visible && v.dirty && v.window.is_some())
            .map(|(sub, _)| sub.clone())
            .collect();
        for sub in stale {
            self.render(&sub, false);
        }
        self.replan(now);
    }

    pub(in crate::engine) fn flush_due(&self, now: u64) -> bool {
        let every = if self.pace.background {
            BACKGROUND_FLUSH_MS
        } else {
            FLUSH_MS
        };
        now.saturating_sub(self.last_flush) >= every
    }

    fn plan_when_due(&mut self, now: u64) {
        let rested = now.saturating_sub(self.pace.last) >= BACKGROUND_REPLAN_MS;
        if !(self.pace.due && (self.pace.prompt || !self.pace.background || rested)) {
            return;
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
        self.plan_in_turn(now);
    }
}
