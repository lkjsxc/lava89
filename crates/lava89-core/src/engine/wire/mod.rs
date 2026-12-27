//! Mirrors the frontend-owned web/src/engine/protocol.ts.
mod act_quote;
pub mod actions;
pub(super) mod activity_rows;
mod acts;
mod article;
mod badges;
mod badges_state;
pub mod cache_hold;
mod cache_policy;
mod cache_read;
mod calendar_events;
mod channels;
mod counts;
mod covered_note;
pub(in crate::engine) mod deep_links;
mod delivery;
mod emoji;
mod emoji_list;
mod event_context;
mod feedback;
pub mod follow_care;
mod follow_packs;
mod generic_face;
mod list_edges;
mod live;
mod mentions;
mod mixed_projection;
mod napplet_post;
mod napplet_reaction;
pub mod note;
pub mod note_commands;
mod notification_evidence;
mod notification_read;
mod notification_subject;
mod notifications;
mod output;
mod output_diff;
mod output_helpers;
mod output_patch;
mod people;
mod pins_state;
mod previews;
mod private_cache;
mod private_lists;
mod profile_more;
mod profile_posts;
mod projected_note;
pub(super) mod publish;
mod publish_types;
pub mod queries;
mod query_rows;
mod query_translate;
mod quote_settle;
mod quote_state;
mod reading;
mod reference_cards;
pub(super) mod references;
mod reply_parent;
mod search;
mod sound_arrival;
mod sources;
mod sources_place;
mod tab_link_kinds;
mod tab_links;
mod thread_projection;
mod timeline;
mod timeline_answer;
mod timeline_clock;
mod timeline_days;
mod timeline_projected;
mod translate;
mod translate_actions;
mod visibility;
mod visibility_state;
mod visibility_terminal;
mod window;
mod zap_flow;
use queries::{Anchor, Config, Query};
use serde::{Deserialize, Serialize};
mod input_debug;
mod input_types;
mod output_types;
pub use input_types::Input;
pub use output_helpers::{
    AccountError, AccountReplacement, AccountReplacementNotice, CryptContext, ExtensionCrypt,
    Failure,
};
pub use output_types::Output;
pub(crate) use publish::long_form;
pub use window::Request as WindowRequest;
impl Session {
    pub fn note_outbox(
        account: &str,
        keys: Vec<String>,
        outbox: &super::network::note_outbox::NoteOutbox,
    ) -> Output {
        let statuses = outbox.statuses(&keys).into_iter().filter(|entry|outbox.status_owner(&entry.id)==Some(account)).map(|entry| serde_json::json!({
            "account": outbox.status_owner(&entry.id),
            "committed": outbox.status_committed(&entry.id),
            "key": entry.key, "id": entry.id, "phase": entry.phase, "attempts": entry.attempts,
            "retryReady": entry.retry_ready,
            "delivery": entry.deliveries.into_iter().map(delivery::value).collect::<Vec<_>>(),
        })).collect();
        Output::NoteOutbox(output_helpers::NoteOutboxReply {
            account: account.into(),
            keys,
            statuses,
            admission: None,
        })
    }
    pub fn note_admitted(
        req: &str,
        account: &str,
        key: &str,
        id: Option<&str>,
        token: u64,
    ) -> Output {
        Output::NoteOutbox(output_helpers::NoteOutboxReply {
            account: account.into(),
            keys: vec![],
            statuses: vec![],
            admission: Some(
                serde_json::json!({"req":req,"account":account,"key":key,"id":id,"token":token}),
            ),
        })
    }
}

/// A message that names only its request, such as a close or a publish fallback.
#[derive(serde::Deserialize, serde::Serialize)]
pub struct ByReq {
    pub req: String,
}

pub const PROTOCOL_VERSION: u32 = 40;
/// Adapter state is per transport client; the engine remains independent of pixels.
#[derive(Default)]
pub struct Session {
    client_scope: Option<u64>,
    // At most one permission per owned subscription, removed on close/reopen.
    cache_policies: std::collections::BTreeMap<String, bool>,
    cache_held: std::collections::BTreeMap<String, cache_hold::Held>,
    pub preview_near: std::collections::BTreeMap<String, Vec<String>>,
    pub preview_visible: Vec<String>,
    pub preview_save_data: bool,
    pub preview_hidden: bool,
    pub queries: std::collections::BTreeMap<String, Query>,
    pub config: Config,
    notification_states: std::collections::BTreeMap<String, notification_evidence::Cached>,
    private_states: std::collections::BTreeMap<String, private_lists::Cached>,
    pins_states: std::collections::BTreeMap<String, pins_state::Cached>,
    badges_states: std::collections::BTreeMap<String, badges_state::Cached>,
    searches: std::collections::BTreeMap<String, search::Cached>,
    timelines: std::collections::BTreeMap<String, timeline::Index>,
    timeline_turn: usize,
    return_keys: std::collections::BTreeMap<String, String>,
    timeline_visible: Option<std::collections::BTreeSet<String>>,
    pub(super) windows: std::collections::BTreeMap<String, (Option<String>, usize, usize)>,
    // One delivered tail key per head-following subscription, cleared on navigation.
    head_tails: std::collections::BTreeMap<String, String>,
    visibility_states: std::collections::BTreeMap<String, visibility_state::Cached>,
    // At most one pending navigation marker per open subscription.
    visibility_navigation: std::collections::BTreeSet<String>,
    reveals: std::collections::BTreeMap<String, visibility::Reveals>,
    pub(super) delivered: std::collections::BTreeMap<String, Vec<serde_json::Value>>,
    // Where each long window's next rotating re-settle starts (see `settled_quote_patch`).
    settle_cursors: std::collections::BTreeMap<String, usize>,
}
impl Session {
    pub fn shared(client: u64) -> Self {
        Self {
            client_scope: Some(client),
            ..Self::default()
        }
    }

    fn view_key<'a>(&self, sub: &'a str) -> std::borrow::Cow<'a, str> {
        match self.client_scope {
            Some(client) => format!("{client}:{sub}").into(),
            None => sub.into(),
        }
    }

    fn view<'a>(&self, sub: &str, engine: &'a super::Engine) -> Option<&'a super::View> {
        engine.views.get(self.view_key(sub).as_ref())
    }

    fn history_horizon(&self, sub: &str, engine: &super::Engine) -> Option<u64> {
        self.view(sub, engine)?.history_horizon
    }

    pub fn ready(shared: bool) -> Output {
        Self::ready_with_account_error(shared, None)
    }
    pub fn ready_account_unavailable(shared: bool) -> Output {
        Self::ready_with_account_error(shared, Some(AccountError::Internal))
    }
    fn ready_with_account_error(shared: bool, account_error: Option<AccountError>) -> Output {
        Output::Ready {
            account_error,
            version: PROTOCOL_VERSION,
            engine: if shared {
                "rust-wasm-shared"
            } else {
                "rust-wasm-worker"
            }
            .into(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct RelayConfig {
    pub url: String,
    pub read: bool,
    pub write: bool,
    pub search: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WriteRelayList {
    pub id: String,
    pub at: u64,
    pub urls: Vec<String>,
    #[serde(default, rename = "readOnly", skip_serializing_if = "Vec::is_empty")]
    pub read_only: Vec<String>,
}
impl WriteRelayList {
    pub fn is_newer_than(&self, other: &Self) -> bool {
        self.at > other.at || (self.at == other.at && self.id < other.id)
    }
}

/// Account badges use the same visible, grouped rows as the notifications feed.
pub fn unread_count(engine: &crate::engine::Engine, account: &str) -> usize {
    notifications::unread(
        &Query {
            source: "notifications".into(),
            account: Some(account.into()),
            ..Default::default()
        },
        engine,
    )
}

pub use notification_read::notification_watermark;

pub use notification_evidence::unread_zap_evidence;
pub use notification_read::{NotificationMark, notification_read_mark};
