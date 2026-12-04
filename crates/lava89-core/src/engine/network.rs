//! Bounded relay scheduler. Time is supplied by the host, including in tests.
use super::protocol::{Output, Query, Source};
use lava89_protocol::{NostrEvent, NostrFilter, filter_to_value, normalize_relay_url};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
#[path = "network_auth.rs"]
pub mod auth;
#[path = "network_batch.rs"]
mod batch;
#[path = "network_cancel.rs"]
mod cancellation;
#[path = "network_capacity.rs"]
mod capacity;
#[path = "network_config.rs"]
mod configuration;
#[path = "network_count_routes.rs"]
mod count_routes;
#[path = "network_coverage.rs"]
mod coverage;
#[path = "network_delivery.rs"]
mod delivery;
#[path = "network_eviction.rs"]
mod eviction;
#[path = "network_fetch_records.rs"]
pub(super) mod fetch_records;
#[path = "network_frontier.rs"]
mod frontier;
#[path = "network_horizon.rs"]
mod horizon;
#[path = "network_information_cache.rs"]
mod information_cache;
#[path = "network_publish_slots.rs"]
mod publish_slots;
#[path = "network_resume.rs"]
mod resume;
use frontier::PageFrontier;
#[path = "network_cache_gaps.rs"]
mod cache_gaps;
#[path = "network_delivery_checks.rs"]
mod delivery_checks;
#[path = "network_lifecycle.rs"]
mod lifecycle;
#[path = "network_lists.rs"]
mod lists;
#[path = "network_messages.rs"]
mod messages;
#[path = "network_metadata.rs"]
mod metadata;
#[path = "network_note_delivery.rs"]
mod note_delivery;
#[path = "network_note_outbox.rs"]
pub mod note_outbox;
#[path = "network_note_recovery.rs"]
mod note_recovery;
#[path = "network_stats.rs"]
mod observations;
#[path = "network_optimizer.rs"]
mod optimizer;
#[path = "network_outbox.rs"]
mod outbox;
#[path = "network_paging.rs"]
mod paging;
#[path = "network_plan.rs"]
mod planning;
#[path = "request_policy.rs"]
mod policy;
#[path = "network_profiles.rs"]
mod profiles;
#[path = "network_progress.rs"]
mod progress;
#[path = "network_publication_history.rs"]
mod publication_history;
#[path = "network_publications.rs"]
mod publications;
#[path = "network_quality.rs"]
mod quality;
#[path = "network_observations.rs"]
mod routing_observations;
#[path = "network_tick.rs"]
mod scheduler;
#[path = "network_startup.rs"]
mod startup;
#[path = "network_stats_relay.rs"]
pub(super) mod stats_relay;
#[path = "network_time_window.rs"]
mod time_window;
#[path = "network_union.rs"]
mod union;
#[path = "network_verification.rs"]
mod verification;
#[path = "network_wake.rs"]
mod wake;
#[path = "read_want_key.rs"]
pub(crate) mod want_key;
use scheduler::filter_live;
pub(super) use stats_relay::publication_kind_is_public as public_kind_for_optimizer;
#[path = "read_plan.rs"]
pub mod read_plan;
type Desired = BTreeMap<(String, String), (NostrFilter, BTreeSet<String>)>;
#[derive(Debug, Clone)]
pub enum Effect {
    Inspect(String),
    Connect(String),
    Disconnect(String),
    Send(String, String),
}
#[path = "network_relay.rs"]
mod relay_state;
pub use relay_state::Relay;
pub(super) struct Request {
    pub relay: String,
    pub wire_id: String,
    pub purpose: &'static str,
    pub priority: u8,
    pub weight: u64,
    pub filter: NostrFilter,
    pub page_filter: NostrFilter, // Logical union, independent of the route cursor.
    pub cached_until: Option<u64>, // Inclusive background repair boundary, never exhaustion proof.
    pub members: BTreeSet<String>,
    pub role: &'static str,
    pub read_slot: bool, // Owns an ordinary reader slot; recovery routes remain separate.
    pub verification_retry: bool, // Local queue loss: replay this span after backlog drains.
    pub sent: bool,
    pub eose: bool,
    pub page_eose: bool, // Historical completion survives live resubscription.
    pub page_answered_at: Option<u64>, // EOSE after queued deliveries have been checked.
    pub deadline: u64,
    pub initial_deadline: u64, // Count deferral ends even if the page keeps retrying.
    pub last_event: Option<u64>,
    pub sent_at: u64,
    pub first_attempt: bool, // An interrupted finite page gets its next attempt to finish.
    pub fair_until: u64,     // Bounded first-page admission grant, never a live rotation lease.
    pub created_at: u64,
    pub first_event_at: Option<u64>,
    pub last_rx: u64,
    pub complete: bool,
    pub live: bool,
    pub union_safe: bool, // Only public, independently revocable view wants may share live envelopes.
    pub list_watch: bool, // Visible TheirHome watch, even when shared with account discovery.
    pub asked: bool,
    pub ready_at: u64,
    pub received: PageFrontier, // At most the transmitted page limit (<= 200) distinct IDs.
    pub page_limit: usize,
    time_pages: Option<time_window::TimePages>,
    pub oldest: Option<u64>,
    pub retry_delay: u64,
    /// Until then an answered background watch takes only a free slot.
    pub rotate_at: u64,
}
pub(super) struct Publication {
    pub req: String,
    pub event: NostrEvent,
    pub auth_account: String, // Original sender; never infer a gift-wrap identity.
    pub deadline: u64,        // Discovery may add destinations until this time.
    pub deliveries: BTreeMap<String, String>,
    // Pending destinations in rule order. Slot wait does not consume the send deadline.
    pub waiting: std::collections::VecDeque<String>,
    // Once admitted: a connection deadline and, for a note, a first-frame ACK deadline.
    pub route_deadlines: BTreeMap<String, (u64, Option<u64>)>,
    // At most one recovery record per planned route in this publication.
    recovery: BTreeMap<String, note_recovery::Recovery>,
    pub(super) recovery_only: bool,
    pub sent: BTreeMap<String, u64>,
    // Ever attempted, independent of reconnect/retry markers.
    pub attempted: BTreeSet<String>,
    pub messages: BTreeMap<String, String>,
    pub observed: BTreeSet<String>,
    pub transport_confirmed: BTreeSet<String>,
    pub reported_success: bool,
    pub recipients: Vec<String>,
    pub inbox_routes: usize,
    pub discovery_pending: bool,
    pub author_list: Option<String>,
    pub author_route_wait_until: u64,
    pub default_routes: Vec<String>,
    pub default_notice_sent: bool,
    pub connect_late: bool,
}
#[derive(Default)]
pub struct Network {
    pub fetches: super::fetch_records::Observer,
    fetch_attempts: fetch_records::FetchAttempts,
    pub(super) last_fetch: Option<fetch_records::Receipt>,
    pub(super) optimizer: crate::optimizer::Optimizer,
    pub(super) ingress: optimizer::Ingress,
    auth_origins: std::collections::VecDeque<String>, // Last 256 auth-gated origins, including retired connections.
    auth_signers: BTreeSet<String>, // At most 32 usable device signer public keys, never persisted.
    auth_active: Option<String>,
    // Job identities survive relay removal/re-admission; exhaustion refuses new AUTH.
    auth_next_job: u64,
    pub relays: BTreeMap<String, Relay>,
    observations: BTreeMap<String, quality::Observation>,
    information: information_cache::Cache,
    secure_transport_only: bool,
    pub quality_revision: u64,
    pub(super) hidden_views_since: Option<u64>,
    next_wake: u64,
    wake_pending: bool,
    timer_paused: bool,
    metadata: metadata::Freshness,
    pub(super) read_outboxes: BTreeSet<String>,
    pub(super) custom_readers: BTreeSet<String>, // At most 64 admitted explicit readers.
    route_cache: outbox::RouteCache,
    pub focused_sub: Option<String>,
    pub now: u64,
    pub(super) next_read_plan: Option<u64>,
    pub relay_order: Vec<String>,
    library_idle_until: u64, // Dedicated library only: bounded configured-socket warm lease.
    pub deferred_relays: BTreeSet<String>,
    pub known: BTreeMap<String, super::wire::RelayConfig>,
    pub(super) configured_reads: BTreeMap<String, bool>, // At most 64 explicit read policies; excludes hints.
    pub(super) requests: BTreeMap<String, Request>,
    // Up to eight detached public selectors per active immutable envelope.
    detached_selectors: BTreeMap<(String, String), BTreeSet<String>>,
    pub(super) reference_results: BTreeMap<String, (u64, super::reference_lookup::State)>,
    pub(super) effects: Vec<Effect>,
    pub(super) output: Vec<Output>,
    pub note_outbox: note_outbox::NoteOutbox,
    pub(super) publications: BTreeMap<String, Publication>,
    publish_cursor: Option<String>, // Last publication to take a transient slot.
    // Last 32 receipts plus results still displayed (<= 128 per client, 32 clients).
    receipts: BTreeMap<String, delivery::Receipt>,
    delivery_watches: BTreeSet<String>,
    // Last 32 plans (<= 2240 destinations each); no event bodies.
    publication_history: std::collections::VecDeque<publication_history::Record>,
    // At most 2048 authored events and 4 MiB of destination URLs; persisted by Worker.
    pub(super) publication_routes: BTreeMap<String, Vec<String>>,
    // FIFO keys for the same 2048 route sets; persisted in this order.
    pub(super) publication_route_order: std::collections::VecDeque<String>,
    // Route URL payload is <= 4 MiB; encoded receipts remain below the 8 MiB boot cap.
    pub(super) publication_route_bytes: usize,
    pub publication_revision: u64,
    next: u64,
    pub(super) profiles_changed: bool,
    pub verifying: bool,
    pub(super) delivery_wire: Option<(String, String)>, // Latest socket admission, consumed synchronously.
    pub(super) invalid_frames: u64,
    pub(super) unmatched_frames: u64,
    pub(super) repeated_deliveries: u64,
    pub(super) reported: BTreeMap<String, String>,
    read_starts: BTreeMap<String, startup::ReadStart>, // Up to 4096 foreground observations, pruned on plan and reset on Open.
}
#[path = "network_library.rs"]
pub mod library;
#[cfg(test)]
#[path = "network_thin_link_test.rs"]
mod thin_link_test;
#[cfg(test)]
#[path = "network_thin_recovery_test.rs"]
mod thin_recovery_test;
