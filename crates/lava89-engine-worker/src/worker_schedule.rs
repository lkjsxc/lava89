//! Coalesce inputs into short work turns and keep a bounded housekeeping deadline.
use super::*;
use crate::{browser::timer::Timer, measure};
use std::rc::Weak;

const VERIFY_DELAY_MS: u32 = 4;
const WORK_DELAY_MS: u32 = 25;
const QUIET_DELAY_MS: u32 = 500;
const INPUT_GRACE_MS: f64 = 100.0;
// A reader's command keeps the short cadence for this long. After it, relay traffic and
// follow-up work share background turns, so an untouched page costs a few turns a second.
const ENGAGED_MS: f64 = 5000.0;
const BACKGROUND_DELAY_MS: u32 = 250;
const BACKGROUND_MAX_MS: u32 = 1000;
// A background turn waits at least this many times its own cost before the next one.
const BACKGROUND_REST: f64 = 8.0;

#[derive(Default)]
pub(super) struct Schedule {
    pub(super) host: Weak<RefCell<Host>>,
    timer: Option<(Timer, u32)>,
    active_until: f64,
    engaged_until: f64,
    last_cost: f64,
    finished_wall_ms: Option<u64>,
}

impl Schedule {
    pub(super) fn cancel(&mut self) {
        self.timer.take();
    }

    #[cfg(feature = "harness")]
    pub(super) fn is_armed(&self) -> bool {
        self.timer.is_some()
    }

    fn background_delay(&self) -> u32 {
        ((self.last_cost * BACKGROUND_REST) as u32).clamp(BACKGROUND_DELAY_MS, BACKGROUND_MAX_MS)
    }

    pub(super) fn arm(&mut self, delay: u32) {
        if self
            .timer
            .as_ref()
            .is_some_and(|(_, armed)| *armed <= delay)
        {
            return;
        }
        let weak = self.host.clone();
        self.timer = Timer::after(delay, move || {
            if let Some(host) = weak.upgrade() {
                turn(&host);
            }
        })
        .ok()
        .map(|timer| (timer, delay));
    }
}

impl Host {
    /// A reader's command: prompt turns now, and prompt relay follow-up for a while after.
    pub(super) fn engage(&mut self) {
        if !self.stopped {
            self.schedule.engaged_until = measure::now() + ENGAGED_MS;
            self.wake();
        }
    }

    /// Finished work somebody may be waiting on: one prompt turn.
    pub(super) fn wake(&mut self) {
        if !self.stopped {
            self.schedule.active_until = measure::now() + INPUT_GRACE_MS;
            self.schedule.arm(WORK_DELAY_MS);
        }
    }

    /// Relay traffic and cache commits nobody asked for just now. Prompt while the reader
    /// is engaged; otherwise they share the next background turn. Verification of what
    /// that turn admits still runs at its own short cadence.
    pub(super) fn wake_background(&mut self) {
        if self.stopped {
            return;
        }
        if measure::now() < self.schedule.engaged_until {
            self.wake();
        } else {
            let delay = self.schedule.background_delay();
            self.schedule.arm(delay);
        }
    }
}

pub(super) fn start(host: &Rc<RefCell<Host>>) {
    let mut h = host.borrow_mut();
    h.schedule.host = Rc::downgrade(host);
    h.engage();
}

fn turn(host: &Rc<RefCell<Host>>) {
    let begin = measure::now();
    let busy = {
        let mut h = host.borrow_mut();
        h.schedule.cancel();
        run(&mut h)
    };
    pump(host);
    let mut h = host.borrow_mut();
    if !h.stopped {
        trending::run(&mut h);
        // Yield between 32-event slices so commands and socket callbacks can run.
        let now = measure::now();
        h.schedule.last_cost = now - begin;
        h.schedule.finished_wall_ms = Some(js_sys::Date::now() as u64);
        let engaged = now < h.schedule.engaged_until;
        let delay = if h.engine.verification_ready() {
            VERIFY_DELAY_MS
        } else if (engaged && busy) || now < h.schedule.active_until {
            WORK_DELAY_MS
        } else if busy {
            h.schedule.background_delay()
        } else {
            // The core also ages requests, expirations and retry deadlines without input.
            QUIET_DELAY_MS
        };
        let delay = action_windows::deadline(&h.action_windows)
            .into_iter()
            .chain(h.engine.network.next_wake_deadline())
            .chain(h.engine.follow_care_deadline())
            .chain(h.trending.wake_at(h.time()))
            .min()
            .map_or(delay, |at| {
                delay.min(at.saturating_sub(h.time()).max(1) as u32)
            });
        h.schedule.arm(delay);
    }
}

fn run(h: &mut Host) -> bool {
    use lava89_core::engine::TickPhase;

    action_windows::dispatch(h);
    action_windows::reap(h);
    let at = h.time();
    if h.loaded
        && !account_failure::failed(h)
        && let Some(finished) = h.schedule.finished_wall_ms
    {
        let gap = (js_sys::Date::now() as u64).saturating_sub(finished);
        h.engine.network.observe_timer_gap(gap, at);
    }
    let begin = measure::now();
    h.engine.set_background(begin >= h.schedule.engaged_until);
    let mut phase_begin = begin;
    let work = h.engine.tick_observed(at, |phase| {
        let activity = match phase {
            TickPhase::Verify => sign_trace::Activity::Verify,
            TickPhase::Plan => sign_trace::Activity::Plan,
            TickPhase::Render => sign_trace::Activity::Render,
        };
        h.sign_trace.span(activity, phase_begin);
        phase_begin = measure::now();
    });
    let mut timeline_pending = false;
    for (id, session) in &h.sessions {
        let mut session = session.borrow_mut();
        for out in session.timeline_tick(&h.engine, at) {
            h.scope.direct(*id, &out);
        }
        timeline_pending |= session.timeline_pending(&h.engine);
    }
    h.sign_trace
        .span(sign_trace::Activity::Timeline, phase_begin);
    h.engine.metrics.tick(measure::now() - begin);
    work || timeline_pending
}
