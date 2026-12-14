use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Window {
    H1,
    H6,
    H24,
}
impl Window {
    pub(super) fn seconds(self) -> u64 {
        match self {
            Self::H1 => 3600,
            Self::H6 => 21600,
            Self::H24 => 86400,
        }
    }
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Cohort {
    All,
    Follows,
}
#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    CacheOnly,
    #[serde(other)]
    Unsupported,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Query {
    pub window: Window,
    pub cohort: Cohort,
    pub mode: Mode,
}
#[derive(Deserialize)]
pub struct Start {
    pub req: String,
    pub query: Query,
}
#[derive(Deserialize)]
pub struct Cancel {
    pub req: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scope {
    pub account: String,
    pub window: Window,
    pub since_s: u64,
    pub until_s: u64,
    pub cohort: Cohort,
    pub follow_base: Option<String>,
    pub cohort_size: Option<u32>,
    pub configured_read_relays: u16,
    pub algorithm_version: u16,
}
#[derive(Default, Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Coverage {
    pub configured_relays: u16,
    pub source_relays: u16,
    pub cohort_size: Option<u32>,
    pub index_visits: u32,
    pub scoped_notes: u32,
    pub scoped_reactions: u32,
    pub scoped_reposts: u32,
    pub admitted_notes: u32,
    pub admitted_reactions: u32,
    pub admitted_reposts: u32,
    pub no_source_evidence: u32,
    pub unresolved_targets: u32,
    pub oversized: u32,
    pub resource_omitted: u32,
    pub author_capped: u32,
    pub term_pairs: u32,
    pub target_pairs: u32,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TermKind {
    Hashtag,
    Latin,
    JapaneseFragment,
}
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TermRow {
    pub kind: TermKind,
    pub key: String,
    pub unique_authors: u32,
}
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteRow {
    pub id: String,
    pub author: String,
    pub created_at_s: u64,
    pub reaction_authors: u32,
    pub repost_authors: u32,
    pub engagement_authors: u32,
}
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Snapshot {
    pub hashtags: Vec<TermRow>,
    pub terms: Vec<TermRow>,
    pub notes: Vec<NoteRow>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    Budget,
    Oversize,
    ConcurrentChange,
    Invalidated,
    Deadline,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    Invalid,
    Busy,
    AccountUnavailable,
    CohortUnavailable,
    PolicyUnavailable,
    Restricted,
    Unsupported,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Outcome {
    CompleteBounded,
    Partial { reasons: Vec<Reason> },
    Failed { code: Error },
    Cancelled,
}
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Update {
    Started {
        scope: Scope,
        coverage: Coverage,
    },
    Snapshot {
        phase: &'static str,
        result: Snapshot,
        coverage: Coverage,
        outcome: Outcome,
    },
    Finished {
        outcome: Outcome,
        coverage: Coverage,
    },
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub req: String,
    pub generation: String,
    pub account_epoch: String,
    pub sequence: u32,
    pub as_of_s: u64,
    pub update: Update,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Invalidated {
    pub req: String,
    pub generation: String,
    pub account_epoch: String,
    pub sequence: u32,
    pub reason: Reason,
}

#[derive(Serialize)]
#[serde(tag = "t")]
pub enum Message {
    #[serde(rename = "trending.state")]
    State(State),
    #[serde(rename = "trending.invalidated")]
    Invalidated(Invalidated),
}
