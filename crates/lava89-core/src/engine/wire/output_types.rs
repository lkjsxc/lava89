use super::output_helpers::CryptContext;
use serde::Serialize;
#[derive(Serialize)]
#[serde(tag = "t", rename_all = "camelCase")]
pub enum Output {
    #[serde(rename = "activity")]
    Activity(crate::engine::activity_data::Answer),
    #[serde(rename = "sync.result")]
    SyncResult {
        req: String,
        status: String,
        records: Vec<crate::engine::sync::Record>,
    },
    #[serde(rename = "signer.pairing")]
    SignerPairing(crate::engine::accounts::pairing::View),
    #[serde(rename = "emoji.history")]
    EmojiHistory(crate::engine::emoji_history::Answer),
    #[serde(rename = "note.outbox")]
    NoteOutbox {
        keys: Vec<String>,
        statuses: Vec<serde_json::Value>,
    },
    #[serde(rename = "cache.reconcile")]
    CacheReconcile {
        sub: String,
        #[serde(rename = "removedKeys")]
        removed_keys: Vec<String>,
        #[serde(rename = "invalidProfileIds")]
        invalid_profile_ids: Vec<String>,
        #[serde(rename = "removedQuoteIds")]
        removed_quote_ids: Vec<String>,
    },
    #[serde(rename = "cache.policy")]
    CachePolicy {
        sub: String,
        allow: bool,
        #[serde(rename = "snapshotWindow", skip_serializing_if = "Option::is_none")]
        snapshot_window: Option<super::cache_policy::SnapshotWindow>,
    },
    Storage {
        req: String,
        report: crate::engine::storage_inspection::Report,
    },
    #[serde(rename = "signer.auth")]
    SignerAuth {
        id: String,
        peer: String,
        method: String,
        url: crate::engine::accounts::secret::SecretText,
        #[serde(rename = "expiresAt")]
        expires_at: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        account: Option<String>,
        #[serde(rename = "actionReq", skip_serializing_if = "Option::is_none")]
        action_req: Option<String>,
    },
    #[serde(rename = "signer.auth.clear")]
    SignerAuthClear {
        id: String,
    },
    #[serde(rename = "zap.quote")]
    ZapQuote {
        req: String,
        quote: crate::engine::zaps::Quote,
    },
    #[serde(rename = "zap.receipts")]
    ZapReceipts {
        req: String,
        page: crate::engine::zaps::ReceiptView,
    },
    #[serde(rename = "article.preview")]
    ArticlePreview(super::article::Preview),
    #[serde(rename = "napplet.artifact")]
    NappletArtifact(crate::napplet::ArtifactReply),
    #[serde(rename = "crypt.cancel")]
    CryptCancel {
        req: String,
    },
    #[serde(rename = "dm.flush")]
    DmFlush {
        req: String,
        account: String,
        phase: String,
    },
    Dm {
        sub: String,
        snapshot: crate::engine::dm::Snapshot,
    },
    Crypt {
        req: String,
        pubkey: String,
        peer: String,
        operation: String,
        data: String,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        background: bool,
        weight: u8,
        #[serde(skip_serializing_if = "Option::is_none")]
        context: Option<CryptContext>,
        #[serde(rename = "expiresAt", skip_serializing_if = "Option::is_none")]
        expires_at: Option<u64>,
    },
    Timeline {
        sub: String,
        timeline: serde_json::Value,
    },
    Stats {
        req: String,
        stats: serde_json::Value,
    },
    RowAtTime {
        req: String,
        sub: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        key: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        at: Option<u64>,
        cached: bool,
    },
    TimeWindow {
        sub: String,
        at: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        key: Option<String>,
        newer: crate::engine::protocol::TimeEdge,
        older: crate::engine::protocol::TimeEdge,
        #[serde(rename = "followList", skip_serializing_if = "Option::is_none")]
        follow_list: Option<crate::engine::protocol::FollowList>,
    },
    Heartbeat,
    GetPublicKey {
        req: String,
        #[serde(rename = "expiresAt")]
        expires_at: u64,
    },
    Reconnect,
    Progress {
        #[serde(skip_serializing_if = "Option::is_none")]
        server: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        phase: Option<String>,
        req: String,
        sent: usize,
        total: usize,
    },
    Ready {
        version: u32,
        engine: String,
        #[serde(rename = "accountError", skip_serializing_if = "Option::is_none")]
        account_error: Option<AccountError>,
    },
    Accounts {
        accounts: Vec<serde_json::Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        active: Option<String>,
    },
    Rows {
        sub: String,
        rows: Vec<serde_json::Value>,
        #[serde(rename = "atTop")]
        at_top: bool,
        #[serde(rename = "atBottom")]
        at_bottom: bool,
    },
    Patch {
        sub: String,
        ops: Vec<serde_json::Value>,
    },
    Fresh {
        sub: String,
        count: usize,
        #[serde(rename = "ownHead", skip_serializing_if = "Option::is_none")]
        own_head: Option<bool>,
    },
    State {
        sub: String,
        state: serde_json::Value,
    },
    Sign {
        req: String,
        pubkey: String,
        event: String,
        #[serde(rename = "actionReq", skip_serializing_if = "Option::is_none")]
        action_req: Option<String>,
        #[serde(rename = "expiresAt", skip_serializing_if = "Option::is_none")]
        expires_at: Option<u64>,
        weight: u8,
    },
    #[serde(rename = "sign.cancel")]
    SignCancel {
        req: String,
    },
    #[serde(rename = "publish.signed")]
    PublishSigned {
        req: String,
        id: String,
    },
    #[serde(rename = "publish.fallback")]
    PublishFallback {
        req: String,
    },
    Delivery {
        req: String,
        relays: Vec<serde_json::Value>,
    },
    Result {
        req: String,
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        cancelled: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<Failure>,
        #[serde(skip_serializing_if = "Option::is_none")]
        delivery: Option<Vec<serde_json::Value>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        uploaded: Option<serde_json::Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        key: Option<String>,
        #[serde(rename = "encryptedKey", skip_serializing_if = "Option::is_none")]
        encrypted_key: Option<String>,
        #[serde(rename = "zapIntent", skip_serializing_if = "Option::is_none")]
        zap_intent: Option<crate::engine::zaps::InvoiceBatch>,
        #[serde(rename = "clientInfo", skip_serializing_if = "Option::is_none")]
        client_info: Option<crate::engine::client_info::Handler>,
        #[serde(rename = "dmDraft", skip_serializing_if = "Option::is_none")]
        dm_draft: Option<Box<crate::engine::dm::drafts::State>>,
        #[serde(rename = "dmDraftRevision", skip_serializing_if = "Option::is_none")]
        dm_draft_revision: Option<String>,
        #[serde(rename = "dmDelivery", skip_serializing_if = "Option::is_none")]
        dm_delivery: Option<crate::engine::dm::drafts::Delivery>,
    },
    Status {
        connected: usize,
        wanted: usize,
        offline: bool,
    },
}
/// Fixed boot classification; storage error details never cross the wire.
#[derive(Serialize)]
#[serde(tag = "code", rename_all = "kebab-case")]
pub enum AccountError {
    Internal,
}
#[derive(Debug, Serialize)]
pub struct Failure {
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}
impl std::fmt::Debug for Output {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Output [redacted]")
    }
}
