use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct Start {
    pub req: String,
    pub query: Query,
}

#[derive(Deserialize)]
pub struct Close {
    pub req: String,
}

#[derive(Deserialize)]
pub struct Query {
    pub target: Target,
    pub mode: Mode,
}

#[derive(Deserialize)]
#[serde(tag = "k", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Target {
    Reference {
        value: String,
    },
    EventId {
        id: String,
    },
    Pubkey {
        pubkey: String,
    },
    Nip05 {
        name: String,
        expected_pubkey: Option<String>,
    },
    LightningAddress {
        address: String,
    },
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Mode {
    CacheOnly,
    ResolveHttps,
}

#[derive(Debug, Serialize)]
pub struct Reply {
    pub req: String,
    pub state: State,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub sequence: u32,
    pub terminal: bool,
    pub observed_at_ms: u64,
    pub outcome: Outcome,
}

#[derive(Debug, Serialize)]
#[serde(tag = "k", rename_all = "camelCase")]
pub enum Outcome {
    Pending,
    Rejected {
        reason: Error,
    },
    Restricted,
    Reference {
        reference: PublicReference,
        evidence: EventEvidence,
    },
    Nip05 {
        binding: NameEvidence,
    },
    Lightning {
        pay: PayEvidence,
    },
}

#[derive(Debug, Serialize)]
#[serde(tag = "k", rename_all = "camelCase")]
pub enum PublicReference {
    Event {
        id: String,
    },
    Key {
        pubkey: String,
    },
    Coordinate {
        kind: u16,
        pubkey: String,
        identifier: String,
    },
}

#[derive(Debug, Serialize)]
pub struct EventEvidence {
    pub availability: CacheStatus,
    pub event: Option<PublicEventIdentity>,
    pub observations: Vec<RelayObservation>,
    pub coverage: Coverage,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicEventIdentity {
    pub id: String,
    pub pubkey: String,
    pub kind: u16,
    pub created_at: u64,
}

#[derive(Debug, Serialize)]
pub struct RelayObservation {
    pub relay: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CacheStatus {
    Held,
    NotRetained,
    DeletedOrExpired,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Coverage {
    RetainedPositiveOnly,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NameEvidence {
    pub mapping: Option<String>,
    pub claim: ClaimStatus,
    pub status: EvidenceStatus,
    pub observed_at_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ClaimStatus {
    MatchesCurrentProfile,
    Mismatch,
    Unavailable,
    NotRequested,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PayEvidence {
    pub status: EvidenceStatus,
    pub pay: Capability,
    pub zap: Capability,
    pub min_msat: Option<u64>,
    pub max_msat: Option<u64>,
    pub nostr_pubkey: Option<String>,
    pub observed_at_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Capability {
    Yes,
    No,
    Unknown,
}

#[derive(Debug, Serialize)]
#[serde(tag = "k", rename_all = "kebab-case")]
pub enum EvidenceStatus {
    CachedUnaged,
    Fresh,
    Unavailable,
    Failure { reason: Error },
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "k", rename_all = "kebab-case")]
pub enum Error {
    Invalid,
    Ambiguous,
    Unsupported,
    TooLarge,
    Busy,
    Timeout,
    FetchBlockedOrNetwork,
    HttpStatus { status: u16 },
    InvalidDocument,
    MappingMismatch,
    Cancelled,
    AccountUnavailable,
}
