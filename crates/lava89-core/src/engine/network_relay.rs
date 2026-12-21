//! Baseline per-connection state.
use super::auth;
#[derive(Default)]
pub struct Relay {
    pub(in crate::engine) publish_only: bool,
    pub(in crate::engine) publish_slot: bool,
    pub(in crate::engine) auth: auth::Authentication,
    pub(in crate::engine) auth_required: bool,
    pub cooldown_until: u64,
    /// Set only when a relay rate-limits an EVENT; a read cooldown never holds a post.
    pub(in crate::engine) write_cooldown_until: u64,
    pub quality_at: u64,
    pub prior_useful: u64,
    pub prior_received: u64,
    pub online: bool,
    pub connecting: bool,
    pub(in crate::engine) upgrade_failed: bool,
    pub(in crate::engine) note_read_pending: bool,
    pub last_rx: u64,
    pub retry_at: u64,
    pub(in crate::engine) discovery_after: u64, // Answered account watches on this socket only.
    pub(in crate::engine) wake_probe: Option<super::wake::Probe>,
    // One timestamp and round-trip measurement per source on this connection.
    pub(in crate::engine) wake_rtt: Option<(u64, u64)>,
    pub(in crate::engine) read_rtt: Option<(u64, u64)>,
    pub(in crate::engine) reply_watch: super::wake::ReplyWatch,
    pub failures: u32,
    pub received: u64,
    pub duplicates: u64,
    pub bytes_in: u64,
    pub bytes_out: u64,
    pub connected_since: Option<u64>,
    pub last_error: Option<String>,
    pub useful: u64,
    pub sent: u64,
    pub max_reqs: usize,
    // Relay-local capacity observation; one slot is retried per rest interval.
    pub(in crate::engine) capacity: Option<(usize, u64)>,
    pub max_filters: usize,
    pub single_filters: bool, // A rejected envelope disables capability inference.
    pub max_limit: u64,
    pub nip11: bool,
    pub info: crate::engine::relay_browse::InfoState,
    pub next_req_at: u64,
    pub latency_ms: Option<u64>,
    pub first_event_ms: Option<u64>,
    pub(in crate::engine) read_timing: crate::optimizer::features::Timing,
    pub(in crate::engine) event_bytes: Option<u64>,
    pub(in crate::engine) last_closed: Option<u64>,
    pub request_uses: u64,
    pub(in crate::engine) observed_request: bool,
    pub timeouts: u32,
}
