//! The Host supplies the committed authority and exact MessagePort. No shared
//! engine output, signer, persistent task or reconnect replay owns this read.
use super::*;
use lava89_core::engine::wire::{Input as I, actions::Action as A};

/// Account transition admission: a transition revokes Follow care before it commits, even if it fails.
pub(super) fn admit(engine: &mut Engine, action: &A) {
    engine.follow_care_transition(transition(action));
}
fn transition(action: &A) -> bool {
    matches!(
        action,
        A::AccountUse { .. }
            | A::AccountRemove { .. }
            | A::AccountReplace { .. }
            | A::AccountAdd { .. }
            | A::AccountImportEncrypted { .. }
            | A::AccountLock { .. }
            | A::AccountUnlock { .. }
    )
}

fn guard(h: &mut Host) {
    if h.account_tasks.iter().any(|(_, _, a)| transition(a)) {
        h.engine.follow_care_transition(true);
    } else if !h.account_busy {
        h.engine.follow_care_transition(false);
    }
}

fn attached(h: &Host, client: u64) -> bool {
    !h.stopped && h.sessions.contains_key(&client) && !h.action_detaches.contains(&client)
}

pub(super) fn input(h: &mut Host, client: u64, input: I) -> Option<I> {
    if !attached(h, client) {
        return (!matches!(input, I::FollowCareStart(_) | I::FollowCareCancel(_))).then_some(input);
    }
    let responses = match input {
        I::FollowCareStart(start) => {
            guard(h);
            let now = h.time();
            h.engine.start_follow_care(client, start, now)
        }
        I::FollowCareCancel(cancel) => h.engine.cancel_follow_care(client, &cancel.req),
        I::Hint { ref hint } => {
            h.engine
                .follow_care_hint(client, hint.page_hidden, hint.save_data);
            return Some(input);
        }
        _ => return Some(input),
    };
    for output in responses {
        h.scope.direct(client, &output);
    }
    None
}

pub(super) fn pump(h: &mut Host) {
    if h.stopped {
        return;
    }
    guard(h);
    let now = h.time();
    for (client, messages) in h.engine.poll_follow_care(now) {
        if !attached(h, client) {
            continue;
        }
        for message in messages {
            h.scope.direct(client, &message);
        }
    }
}
