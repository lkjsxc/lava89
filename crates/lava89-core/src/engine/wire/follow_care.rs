//! Owner-only finite observations. No arbitrary filter, account or relay input.
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Start {
    pub req: String,
    pub query: Query,
}

#[derive(Deserialize)]
pub struct Cancel {
    pub req: String,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Query {
    Recovery {
        mode: ReadMode,
    },
    Dormancy {
        mode: ReadMode,
        offset: u32,
        count: u16,
        expected_base: String,
    },
    History {
        mode: HistoryMode,
        offset: u32,
        count: u16,
    },
    #[serde(other)]
    Unsupported,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum ReadMode {
    CacheOnly,
    Probe,
    #[serde(other)]
    Unsupported,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HistoryMode {
    Inspect,
    CaptureLocal,
    ProbeAndCaptureLocal,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub req: String,
    pub generation: String,
    pub account_epoch: String,
    pub sequence: u32,
    pub as_of_ms: u64,
    pub update: Update,
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Update {
    /// Scope control only. Can follow the last data update, including Finished.
    Revoked,
    Started {
        account: String,
        cohort_base: Base,
        planned: Progress,
    },
    RecoveryChunk {
        relay: Option<String>,
        snapshot: Snapshot,
        offset: u16,
        members: Vec<String>,
        last: bool,
    },
    RelayProgress {
        observation: Observation,
    },
    Finished {
        outcome: Outcome,
        progress: Progress,
    },
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Base {
    Held { id: String, created_at_s: u64 },
    NotRetained,
    Rejected { reason: Reason },
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: String,
    pub created_at_s: u64,
    pub distinct_members: u32,
    pub evidence: Evidence,
    pub redacted: bool,
}

#[derive(Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Evidence {
    CanonicalCache,
    VerifiedRelay { received_at_ms: u64 },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Observation {
    pub relay: String,
    /// Not among the reader's relay settings.
    pub outside: bool,
    pub status: Status,
    pub snapshot: Option<String>,
    pub verified_count: u16,
}

#[derive(Clone, Copy, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Status {
    Queued,
    Sent,
    Verifying,
    EoseVerified,
    EoseNoMatching,
    Partial { reason: Reason },
}

#[derive(Clone, Copy, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    Timeout,
    Capacity,
    Closed,
    RateLimited,
    Malformed,
    InvalidSignature,
    DeletedOrExpired,
    Oversize,
    QueueLoss,
    ExcessRows,
    PolicyChanged,
}

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub eligible_relays: u16,
    pub skipped: Skipped,
    pub selected_relays: u16,
    /// Of the eligible, those outside the reader's relay settings; asked last.
    pub outside_relays: u16,
    pub scheduled_filters: u32,
    pub sent_filters: u32,
    pub terminal_filters: u32,
    pub verified_filters: u32,
    pub omitted: u32,
}

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skipped {
    pub offline: u16,
    pub blocked: u16,
    pub disabled: u16,
    pub unconfigured: u16,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Outcome {
    CompleteBounded,
    Partial,
    Failed { error: Error },
    Cancelled,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    Invalid,
    Busy,
    AccountUnavailable,
    Unsupported,
    Restricted,
    TooLarge,
}
