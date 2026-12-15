//! A mute edit refused as `stale-list` is prepared once more from the list the engine now holds.
use super::*;

/// The engine reads the owner's mute list from its write relays before building a prepared edit, so a newer list
/// held by another device arrives after this Worker prepared its base and the edit is refused as `stale-list`. Such
/// a refusal is not shown: the edit is prepared once more from the list now held, inside the same action window. A
/// second refusal, or any other answer, reaches the client. Returns whether the output was taken.
pub(in super::super) fn output(h: &mut Host, output: &Output) -> bool {
    let (Output::Result { req, .. } | Output::Error { req: Some(req), .. }) = output else {
        return false;
    };
    let Some(at) = h.mute_edits.submitted.iter().position(|(k, _)| k == req) else {
        return false;
    };
    let (_, mut job) = h.mute_edits.submitted.remove(at);
    if !matches!(output, Output::Error { code, .. } if code == "stale-list")
        || check(h, &job).is_err()
        || h.mute_edits.active.contains(&job.account)
    {
        return false;
    }
    job.retried = true;
    h.mute_edits.active.insert(job.account.clone());
    h.mute_edits.queued.push(job);
    h.wake();
    true
}
