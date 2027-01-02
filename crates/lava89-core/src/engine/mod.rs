//! Pure engine. Explicit time and effect outputs make long-idle failures testable.
pub mod account_storage;
pub mod accounts;
pub mod action_window;
pub mod activity_data;
mod acts;
pub mod avatars;
mod badges;
pub mod bench;
pub mod bunker;
pub mod cache;
pub mod calendar_events;
mod calendar_rsvp;
mod channel_actions;
mod channel_create;
mod channel_pending;
pub mod channels;
pub mod check;
pub mod client_info;
mod client_tag;
pub mod clients;
mod commands;
mod comment_publish;
mod custom_feed;
pub mod discovery;
pub mod dm;
mod dm_network;
mod emoji;
mod emoji_edit;
pub mod emoji_history;
mod emoji_home;
mod emoji_pending;
mod even_history;
mod event_context;
pub mod feedback;
pub mod fetch_records;
mod filter_identity;
pub mod follow_care;
pub mod follow_drop;
mod follow_packs;
pub mod global;
mod history;
mod history_progress;
mod hydration;
mod identities;
mod ingest;
mod input;
mod input_open;
mod lifecycle;
mod list_events;
mod live;
mod live_chat;
mod live_send;
pub mod local_reads;
mod mention_people;
pub mod metrics;
pub mod mute_edit;
pub mod native_wallet;
mod nearby;
pub mod network;
mod network_limits;
mod note_hydration;
mod note_retry;
pub use note_hydration::NoteHydration;
mod note_routes;
mod outbox_discovery;
mod petnames;
mod pins;
mod poll_vote;
mod polls;
pub mod preview;
mod private_cache;
pub mod private_lists;
mod profile_more;
pub mod protocol;
pub mod public_reads;
mod publication_discovery;
pub mod publication_plan;
mod publication_routes;
pub mod query;
mod query_filter;
mod query_hidden;
mod query_predicates;
mod query_store;
pub(crate) mod reference_hints;
mod reference_lookup;
pub mod relay_browse;
mod rich;
mod row_media;
mod row_model;
pub mod rows;
mod search_terms;
pub mod settings;
pub mod signer_orchestration;
mod sound_arrival;
pub mod storage_inspection;
mod thread;
mod tick;
mod time_window;
mod time_window_relay;
pub mod traffic;
mod zap_flow;
pub use tick::TickPhase;
pub mod sync;
pub mod trending;
pub mod upload;
pub mod upload_jobs;
pub mod visibility;
mod wants;
mod weighted_retention;
pub mod weights;
mod window_memo;
mod window_reuse;
mod windows;
pub mod wire;
mod zap_runtime;
mod zap_visible;
mod zap_wants;
pub mod zaps;
use crate::store::Store;
use lava89_protocol::{NostrEvent, UnsignedNostrEvent};
use network::Network;
use protocol::{Input, Output, Query};
use rows::Row;
use std::collections::{BTreeMap, VecDeque};
pub struct View {
    query: Query,
    anchor: Option<String>,
    time_window: Option<time_window::Pivot>,
    reading: Option<String>,
    // At most 32 near card identities per view. None preserves older clients.
    near_refs: Option<Vec<String>>,
    head_through: Option<String>,
    before: usize,
    after: usize,
    rows: Vec<Row>,
    // Native row proof belongs to the last render, never the plan memo.
    projection: Option<window_reuse::Memo>,
    // The last selected window, reused by plans and history refill (see window_memo).
    window: Option<std::rc::Rc<window_memo::Window>>,
    opened_at: u64,
    opened_after: u64,
    invalid_deliveries: u64,
    visible: bool,
    dirty: bool,
    history: Option<lava89_protocol::NostrFilter>, // One per view; released on hide/close.
    notification_history: Option<lava89_protocol::NostrFilter>,
    // At most one historical page per custom-feed branch (16).
    custom_history: Vec<(lava89_protocol::NostrFilter, lava89_protocol::NostrFilter)>,
    // Only addresses still in the badge view (at most BADGES).
    badge_reads: std::collections::HashSet<String>,
    history_horizon: Option<u64>,
    history_end_proved: bool,
    history_scope: Option<even_history::ProofScope>,
    at_bottom: bool,
    source_exhausted: bool,
}
struct Signing {
    event: UnsignedNostrEvent,
    deadline: u64,
    replaceable_base_id: Option<String>,
    follow_selection: Option<protocol::FollowSelection>,
    note_key: Option<String>,
}
pub struct Engine {
    care: follow_care::Book,
    pub follow_lists: follow_drop::Lists,
    local_reads: local_reads::State,
    dm_wants: Vec<dm::routing::Want>,
    pub previews: preview::Previews,
    pub zaps: zaps::State,
    zap_demand: zap_visible::Demand,
    pending_publications: usize,
    pace: wants::Pace,
    note_routes: note_routes::NoteRoutes,
    // Signed local notes before their first frame, at most the 64 publication jobs.
    tentative_notes: std::collections::BTreeSet<String>,
    // Signed stream chat no relay has taken yet, at most the 64 publication jobs (live_send.rs).
    tentative_chat: std::collections::BTreeSet<String>,
    // At most 64 creates (both outcomes) and 64 pending owner-list lookups (20s).
    channel_creates: BTreeMap<String, channel_create::Creation>,
    channel_pending: BTreeMap<String, channel_pending::Pending>,
    pub client_tag: bool,
    // One override per admitted device account.
    pub client_tag_accounts: BTreeMap<String, bool>,
    writable_profile_account: Option<String>,
    client_info: client_info::Lookups,
    emoji_history: emoji_history::State,
    activity_data: activity_data::State,
    emoji_pending: BTreeMap<String, emoji_pending::Pending>,
    pub discovery_accounts: Vec<String>,
    saved_retention_accounts: Vec<String>,
    pub discovery_relays: Vec<String>,
    pub servers: BTreeMap<String, feedback::ServerVerdict>,
    server_revision: u64,
    pub private_lists: BTreeMap<String, Vec<Vec<String>>>,
    pub private_reads: private_lists::Reads,
    pub seen: BTreeMap<String, u64>,
    pub notification_ties: BTreeMap<String, std::collections::BTreeSet<String>>,
    pub notification_zaps: BTreeMap<String, zaps::ReadState>,
    #[cfg(test)]
    notification_cards: std::cell::Cell<usize>,
    #[cfg(test)]
    notification_candidates: std::cell::Cell<usize>,
    pub metrics: metrics::Metrics,
    pub store: Store,
    pub read_contexts: cache::ReadContexts,
    /// False when persisted history extends beyond the hydrated store: no partial time rail.
    pub cached_history_complete: bool,
    /// The page's local days for the time rail; UTC until the Worker sets the browser's own.
    pub calendar: Box<dyn crate::calendar::Calendar>,
    pub signed_out_global_filter: bool,
    pub pending: crate::persistence::PendingEvents,
    pub network: Network,
    views: BTreeMap<String, View>,
    signing: BTreeMap<String, Signing>,
    /// Signed RSVPs awaiting their relays, by event id; stored only once one accepts.
    rsvp_flights: calendar_rsvp::Flights,
    outgoing: Vec<Output>,
    sound_dm: BTreeMap<String, u64>,
    verifier: lava89_protocol::EventVerifier,
    queue: VecDeque<ingest::QueuedEvent>,
    // At most 4096 candidates. Malformed IDs share one fallback bucket.
    queued_ids: std::collections::HashMap<Option<crate::store::compact::Id>, u16>,
    queue_bytes: usize,
    pressure_cursor: usize,
    last_flush: u64,
    pub verified: u64,
    pub rejected: u64,
    pub dropped: u64,
    delivery_sequence: u64,
}

#[cfg(test)]
mod kind_effects_test;
