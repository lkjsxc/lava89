use super::queries::{Config, Hint, Query};
use super::{RelayConfig, actions::Action};
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "camelCase")]
pub enum Input {
    #[serde(rename = "check.start")]
    CheckStart(crate::engine::check::Start),
    #[serde(rename = "check.close")]
    CheckClose(crate::engine::check::Close),
    #[serde(rename = "follow-care.start")]
    FollowCareStart(super::follow_care::Start),
    #[serde(rename = "follow-care.cancel")]
    FollowCareCancel(super::follow_care::Cancel),
    #[serde(rename = "trending.start")]
    TrendingStart(crate::engine::trending::Start),
    #[serde(rename = "trending.cancel")]
    TrendingCancel(crate::engine::trending::Cancel),
    RetryHistory(super::window::RetryHistory),
    #[serde(rename = "wallet.watch")]
    WalletWatch {
        req: String,
        account: String,
    },
    #[serde(rename = "wallet.close")]
    WalletClose {
        req: String,
    },
    #[serde(rename = "wallet.command")]
    WalletCommand {
        req: String,
        account: String,
        command: serde_json::Value,
    },
    #[serde(rename = "activity")]
    Activity {
        req: String,
        query: crate::engine::activity_data::Request,
    },
    #[serde(rename = "activity.close")]
    ActivityClose(super::ByReq),
    #[serde(rename = "sync.request")]
    SyncRequest(crate::engine::sync::JobRequest),
    #[serde(rename = "sync.persisted")]
    SyncPersisted(crate::engine::sync::Persisted),
    #[serde(rename = "sync.cancel")]
    SyncCancel,
    #[serde(rename = "sync.signer.reply")]
    SyncSignerReply {
        call: String,
        value: Option<String>,
        error: Option<String>,
    },
    #[serde(rename = "emoji.history")]
    EmojiHistory {
        req: String,
        account: String,
    },
    #[serde(rename = "emoji.history.close")]
    EmojiHistoryClose(super::ByReq),
    #[serde(rename = "note.outbox")]
    NoteOutbox(super::note_commands::Query),
    #[serde(rename = "note.authorize")]
    NoteAuthorize(super::note_commands::Authorization),
    #[serde(rename = "note.cancel")]
    NoteCancel(super::ByReq),
    #[serde(rename = "note.discard")]
    NoteDiscard(super::note_commands::Draft),
    #[serde(rename = "note.wake")]
    NoteWake(super::note_commands::Wake),
    #[serde(rename = "media.observed")]
    MediaObserved {
        observation: crate::engine::fetch_records::PlainImage,
    },
    #[serde(rename = "avatar.want")]
    AvatarWant {
        req: String,
        url: String,
        #[serde(default, rename = "observePublic")]
        observe_public: bool,
        /// 0 on screen, 1 the next rows, 2 further along the feed.
        #[serde(default)]
        rank: u8,
    },
    #[serde(rename = "avatar.close")]
    AvatarClose {
        req: String,
    },
    #[serde(rename = "cache.hold")]
    CacheHold {
        sub: String,
        rows: Vec<super::cache_hold::HeldRow>,
    },
    #[serde(rename = "storage.inspect")]
    StorageInspect(super::ByReq),
    #[serde(rename = "storage.close")]
    StorageClose(super::ByReq),
    #[serde(rename = "signer.pairing.watch")]
    SignerPairingWatch,
    #[serde(rename = "signer.auth.cancel")]
    SignerAuthCancel {
        id: String,
        reason: Option<String>,
    },
    #[serde(rename = "zap.quote")]
    ZapQuote {
        req: String,
        query: crate::engine::zaps::QuoteInput,
    },
    #[serde(rename = "zap.receipts")]
    ZapReceipts {
        req: String,
        query: crate::engine::zaps::ReceiptInput,
    },
    #[serde(rename = "zap.close")]
    ZapClose {
        req: String,
    },
    #[serde(rename = "dm.flushed")]
    DmFlushed {
        req: String,
        ok: bool,
    },
    #[serde(rename = "dm.open")]
    DmOpen {
        sub: String,
        query: crate::engine::dm::Query,
        visible: Option<bool>,
    },
    #[serde(rename = "dm.close")]
    DmClose {
        sub: String,
    },
    #[serde(rename = "dm.visible")]
    DmVisible {
        sub: String,
        visible: bool,
    },
    #[serde(rename = "dm.more")]
    DmMore {
        sub: String,
    },
    Crypted {
        req: String,
        value: Option<String>,
        error: Option<String>,
    },
    #[serde(rename = "upload.cancel")]
    UploadCancel {
        req: String,
    },
    Reading {
        sub: String,
        key: Option<String>,
    },
    References {
        sub: String,
        ids: Vec<String>,
    },
    Preview {
        sub: String,
        ids: Vec<String>,
    },
    Stats {
        req: String,
    },
    RowAtTime {
        req: String,
        sub: String,
        at: u64,
    },
    #[serde(rename = "article.preview")]
    ArticlePreview {
        req: String,
        markdown: String,
    },
    #[serde(rename = "napplet.artifact")]
    NappletArtifact {
        req: String,
        event: serde_json::Value,
        bundled: Option<String>,
        account: Option<String>,
    },
    #[serde(rename = "napplet.artifact.close")]
    NappletArtifactClose {
        req: String,
    },
    #[serde(rename = "napplet.manifests")]
    NappletManifests {
        events: Vec<serde_json::Value>,
    },
    Configure {
        config: Config,
    },
    Relays {
        relays: Vec<RelayConfig>,
        account: Option<String>,
        cached: Option<super::WriteRelayList>,
        defaults: Option<Vec<String>>,
        #[serde(default, rename = "usesDefaults")]
        uses_defaults: bool,
    },
    Heartbeat {
        #[serde(default)]
        wake: bool,
        probe: Option<u64>,
    },
    Detach,
    PublicKey {
        req: String,
        pubkey: Option<String>,
        error: Option<String>,
    },
    Hint {
        hint: Hint,
    },
    Open {
        sub: String,
        query: Box<Query>,
        visible: Option<bool>,
        #[serde(default, rename = "referenceViewport")]
        reference_viewport: bool,
        window: Option<Box<super::WindowRequest>>,
    },
    Close {
        sub: String,
    },
    Window {
        sub: String,
        #[serde(flatten)]
        request: super::WindowRequest,
    },
    #[serde(rename = "action.window")]
    ActionWindow(crate::engine::action_window::wire::Command),
    Act {
        req: String,
        action: Action,
    },
    Signed {
        req: String,
        event: Option<String>,
        error: Option<String>,
    },
}
