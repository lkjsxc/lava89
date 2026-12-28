//! Structured-clone contract. Keep transport serialization at the host boundary.
#[path = "protocol_output.rs"]
mod output;
pub use output::{FollowList, Output, Patch, TimeEdge};
#[path = "protocol_delivery.rs"]
mod delivery;
pub use delivery::Delivery;
use lava89_protocol::NostrEvent;
use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SearchTerm {
    pub key: String,
    pub values: Vec<String>,
    pub not: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InitialWindow {
    pub anchor: Option<String>,
    pub before: usize,
    pub after: usize,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Input {
    DeliveryWatch {
        reqs: Vec<String>,
    },
    Open {
        sub: String,
        query: Query,
    },
    OpenVisible {
        sub: String,
        query: Query,
        visible: bool,
        window: Option<InitialWindow>,
        #[serde(default)]
        reference_viewport: bool,
    },
    Close {
        sub: String,
    },
    CacheRead {
        sub: String,
        ids: Vec<String>,
    },
    References {
        sub: String,
        ids: Vec<String>,
    },
    Reading {
        sub: String,
        id: Option<String>,
    },
    RetryHistory {
        sub: String,
    },
    Window {
        sub: String,
        anchor: Option<String>,
        before: usize,
        after: usize,
    },
    WindowAtMonth {
        sub: String,
        anchor: Option<String>,
        month: u64,
        before: usize,
        after: usize,
    },
    FollowHead {
        sub: String,
        through: String,
        after: usize,
    },
    WindowAtTime {
        sub: String,
        at: u64,
        before: usize,
        after: usize,
    },
    Action {
        req: String,
        account: String,
        action: Action,
    },
    Signed {
        req: String,
        event: Option<NostrEvent>,
        error: Option<String>,
    },
    OptimizerHint(crate::optimizer::features::Interaction),
    LinkHint {
        hint: Option<crate::optimizer::link::Hint>,
    },
    Hint {
        #[serde(rename = "visibleSubs")]
        visible_subs: Vec<String>,
        #[serde(default, rename = "focusedSub")]
        focused_sub: Option<String>,
        #[serde(default, rename = "pageHidden")]
        page_hidden: bool,
        #[serde(default)]
        idle: bool,
        #[serde(default, rename = "saveData")]
        save_data: bool,
    },
    GlobalPolicy {
        enabled: bool,
    },
    Configure {
        relays: Vec<String>,
    },
}
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    pub source: Source,
    pub account: Option<String>,
    pub target: Option<String>,
    #[serde(default)]
    pub filters: Filters,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    Home,
    TheirHome,
    People,
    #[default]
    Global,
    Profile,
    Thread,
    Notifications,
    Search,
    Hashtag,
    Bookmarks,
    Pins,
    List,
    Relay,
    Followers,
    Following,
    Mutes,
    Relays,
    Diagnostics,
    MediaServers,
    Emoji,
    Channels,
    Channel,
    Custom,
    CustomFeeds,
    /// Zap receipts; `show` picks the scope (zap_flow.rs). Wire rows are the
    /// provider-authorized ledger; native query rows are raw discovery
    /// candidates, never amounts to count.
    Zaps,
    /// NIP-52 calendar events; `show`, `since` and `target` (calendar_events).
    Calendar,
    /// NIP-53 kind 30311 activities the read relays serve, ranked by state (live.rs).
    Live,
    /// One kind 30311 activity (target: its coordinate) and its kind 1311 chat (live.rs).
    Stream,
    /// NIP-58 badges, read-only; the target or `show` picks the view (badges.rs).
    Badges,
    /// Public NIP-51 follow packs (kind 39089); `show` picks the scope and
    /// `target` selects one address (follow_packs.rs).
    FollowPacks,
}
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Filters {
    pub scope: Option<super::emoji_home::Scope>,
    pub authors: Option<Vec<String>>,
    pub since: Option<u64>,
    pub until: Option<u64>,
    pub types: Option<Vec<String>>,
    pub media: Option<bool>,
    pub replies: Option<bool>,
    pub reposts: Option<bool>,
    pub language: Option<String>,
    pub languages: Option<Vec<String>>,
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub terms: Vec<SearchTerm>,
    pub phrases: Option<Vec<String>>,
    pub exclude: Option<Vec<String>>,
    pub has: Option<Vec<String>>,
    pub from: Option<Vec<String>>,
    pub notifications: Option<bool>,
    pub show: Option<String>,
    pub applet: Option<AppletRead>,
    pub custom_feed: Option<serde_json::Value>,
    #[serde(skip)]
    pub custom_relays: Option<Vec<String>>,
    #[serde(skip)]
    pub custom_clock: Option<u64>,
    #[serde(default)]
    pub relay_hints: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AppletRead {
    #[serde(default)]
    pub filter: serde_json::Value,
    #[serde(default)]
    pub filters: Option<Vec<serde_json::Value>>,
    #[serde(default)]
    pub relays: Vec<String>,
    #[serde(default)]
    pub events: bool,
    #[serde(default)]
    pub manifests: bool,
    /// A one-shot read: each filter's `limit` also bounds its cached events.
    #[serde(default)]
    pub finite: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayEntry {
    pub url: String,
    pub read: bool,
    pub write: bool,
}
#[path = "protocol_action.rs"]
mod action;
pub use action::{Action, FollowSelection};
