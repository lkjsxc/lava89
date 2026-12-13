//! Permanent Host disposal. In-memory state only; durable storage is untouched.
use super::*;

pub(super) fn stop(h: &mut Host) {
    h.stopped = true;
    h.trending = Default::default();
    // Mute before revocation: abort callbacks and late effects cannot reply.
    h.scope.close();
    h.engine.stop_follow_care();
    h.note_outbox.release_delivery();
    account_store::stop(h);
    storage::stop(h);
    h.napplets.cancel_client(None);
    h.record_sync.cancel_client(None);
    h.native_wallet.cancel_client(None);
    avatars::stop(h);
    bunker::sync(h);
    pairing::stop(h);
    h.checks.reset();
    zaps::stop(h);
    wallets::stop(h);
    push::cancel(h, None);
    direct_messages::sync(h);
    private_lists::sync(h);
    uploads::control::stop(h);
    relay_auth::stop(h);
    h.accounts = Default::default();
    h.account_tasks.clear();
    h.startup.clear();
    h.sign_trace = Default::default();
    // The handle cannot resume. Drop private policy, core anchors, pending output
    // and per-client projections rather than retaining an unusable cache.
    h.engine = Engine::new();
    h.sessions.clear();
    h.loaded = false;
    h.schedule.cancel();
    h.sockets.clear();
    if let Some(db) = h.db.take() {
        db.close();
    }
}
