//! Browser timer delays in milliseconds, independent of the JS clock.
pub(crate) const PROMPT: u32 = 25;
const QUIET: u32 = 500;
const VERIFY: u32 = 4;

/// Relay replies and persistence completions may follow an expensive turn.
/// While engaged, leave room for two turns' worth of work to collect, capped
/// at one relay request interval. Reader commands still arm PROMPT directly.
pub(crate) fn follow_up(engaged: bool, cost_ms: f64) -> u32 {
    if engaged {
        ((cost_ms * 2.0) as u32).clamp(PROMPT, 100)
    } else {
        ((cost_ms * 8.0) as u32).clamp(250, 1000)
    }
}

pub(crate) fn next(verifying: bool, engaged: bool, active: bool, busy: bool, cost_ms: f64) -> u32 {
    if verifying {
        VERIFY
    } else if engaged && (busy || active) {
        follow_up(true, cost_ms)
    } else if active {
        PROMPT
    } else if busy {
        follow_up(false, cost_ms)
    } else {
        QUIET
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn costly_engaged_turns_batch_replies_and_pending_work_with_a_ceiling() {
        for (cost, delay) in [(0.0, 25), (20.0, 40), (40.0, 80), (250.0, 100)] {
            assert_eq!(follow_up(true, cost), delay);
            assert_eq!(next(false, true, true, false, cost), delay);
            assert_eq!(next(false, true, false, true, cost), delay);
            assert_eq!(next(true, true, true, true, cost), 4);
        }
    }

    #[test]
    fn quiet_background_and_direct_wakes_keep_their_cadence() {
        assert_eq!(next(false, true, false, false, 80.0), 500);
        assert_eq!(next(false, false, true, true, 80.0), 25);
        for (cost, delay) in [(0.0, 250), (50.0, 400), (250.0, 1000)] {
            assert_eq!(follow_up(false, cost), delay);
            assert_eq!(next(false, false, false, true, cost), delay);
        }
    }
}
