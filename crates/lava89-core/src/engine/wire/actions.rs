pub use super::publish_types::{Draft, Emoji, LongForm, Mention, Publish, SignedHandoff, Uploaded};
use serde::Deserialize;
mod support;
use crate::engine::mute_edit::{Edit, Visibility};
pub use support::{Follow, FollowMany, MuteTarget, PushMode, RelayEntry};
#[derive(Deserialize)]
#[serde(tag = "a", rename_all = "camelCase")]
#[rustfmt::skip]
pub enum Action {
    #[serde(rename = "traffic.reset")]
    TrafficReset,
    #[serde(rename = "note.reveal")]
    NoteReveal {
        sub: String,
        key: String,
        reveal: bool,
    },
    #[serde(rename = "link.check")]
    LinkCheck {
        route: String,
        #[serde(rename = "ref")]
        reference: String,
    },
    #[serde(rename = "client.info")]
    ClientInfo { address: String },
    #[serde(rename = "push.request")]
    PushRequest {
        #[serde(rename = "as")]
        account: String,
        mode: PushMode,
        body: String,
    },
    #[serde(rename = "zap.invoice")]
    ZapInvoice {
        #[serde(rename = "as")]
        account: String,
        intent: crate::engine::zaps::InvoiceInput,
    },
    #[serde(rename = "wallet.connect")]
    WalletConnect {
        #[serde(rename = "as")]
        account: String,
        uri: crate::engine::accounts::secret::SecretText,
    },
    #[serde(rename = "wallet.disconnect")]
    WalletDisconnect {
        #[serde(rename = "as")]
        account: String,
    },
    #[serde(rename = "wallet.balance")]
    WalletBalance {
        #[serde(rename = "as")]
        account: String,
    },
    #[serde(rename = "wallet.pay")]
    WalletPay {
        #[serde(rename = "as")]
        account: String,
        #[serde(rename = "requestId")]
        request_id: String,
        #[serde(rename = "paymentHash")]
        payment_hash: String,
    },
    #[serde(rename = "lists.retry")]
    ListsRetry {
        #[serde(rename = "as")]
        account: String,
    },
    #[serde(rename = "dm.editor")]
    DmEditor {
        #[serde(rename = "as")]
        account: String,
        editor: String,
        open: bool,
        dirty: Option<bool>,
    },
    #[serde(rename = "dm.draft.load")]
    DmDraftLoad {
        #[serde(rename = "as")]
        account: String,
        tab: String,
    },
    #[serde(rename = "dm.draft.save")]
    DmDraftSave {
        #[serde(rename = "as")]
        account: String,
        tab: String,
        state: crate::engine::dm::drafts::State,
        expected: Option<String>,
    },
    #[serde(rename = "dm.draft.clear")]
    DmDraftClear {
        #[serde(rename = "as")]
        account: String,
        tab: String,
        expected: Option<String>,
    },
    #[serde(rename = "dm.send")]
    DmSend {
        #[serde(rename = "as")]
        account: String,
        draft: crate::engine::dm::Draft,
    },
    #[serde(rename = "dm.seen")]
    DmSeen {
        #[serde(rename = "as")]
        account: String,
        conversation: String,
    },
    #[serde(rename = "dm.relays.save")]
    DmRelaysSave {
        #[serde(rename = "as")]
        account: String,
        relays: Vec<String>,
    },
    Publish {
        #[serde(rename = "as")]
        account: String,
        what: Publish,
    },
    Follow(support::Follow),
    #[serde(rename = "follow.many")]
    FollowMany(support::FollowMany),
    #[serde(rename = "petname.set")]
    Petname(support::Petname),
    Mute {
        #[serde(rename = "as")]
        account: String,
        target: MuteTarget,
        on: bool,
        visibility: Option<Visibility>,
    },
    #[serde(rename = "mute.edit")]
    MuteEdit {
        #[serde(rename = "as")]
        account: String,
        edits: Vec<Edit>,
    },
    Bookmark {
        #[serde(rename = "as")]
        account: String,
        id: String,
        on: bool,
    },
    Pin {
        #[serde(rename = "as")]
        account: String,
        id: String,
        on: bool,
    },
    #[serde(rename = "emoji.retry")]
    EmojiRetry {
        #[serde(rename = "as")]
        account: String,
        id: String,
    },
    #[serde(rename = "emoji.set")]
    EmojiSet(crate::engine::emoji_home::Request),
    #[serde(rename = "emoji.edit")]
    EmojiEdit {
        #[serde(rename = "as")]
        account: String,
        change: crate::engine::emoji_edit::Change,
        on: bool,
    },
    #[serde(rename = "profile.save")]
    ProfileSave {
        #[serde(rename = "as")]
        account: String,
        profile: serde_json::Value,
    },
    #[serde(rename = "relays.save")]
    RelaysSave {
        #[serde(rename = "as")]
        account: String,
        relays: Vec<RelayEntry>,
    },
    #[serde(rename = "servers.save")]
    ServersSave {
        #[serde(rename = "as")]
        account: String,
        servers: Vec<String>,
    },
    #[serde(rename = "servers.check")]
    ServersCheck { server: String },
    #[serde(rename = "channel.join")]
    ChannelJoin {
        #[serde(rename = "as")]
        account: String,
        id: String,
        on: bool,
    },
    #[serde(rename = "channel.save")]
    ChannelSave {
        #[serde(rename = "as")]
        account: String,
        id: Option<String>,
        channel: serde_json::Value,
    },
    #[serde(rename = "channel.seen")]
    ChannelSeen {
        #[serde(rename = "as")]
        account: String,
        id: String,
    },
    Seen { #[serde(rename = "as")] account: String },
    #[serde(rename = "follow-drop.told")]
    FollowDropTold { #[serde(rename = "as")] account: String },
    #[serde(rename = "account.add")]
    AccountAdd { how: String, key: Option<String> },
    #[serde(rename = "account.replace")]
    AccountReplace { token: String, accept: bool },
    #[serde(rename = "account.importEncrypted")]
    AccountImportEncrypted {
        key: String,
        password: crate::engine::accounts::secret::SecretText,
    },
    #[serde(rename = "account.unlock")]
    AccountUnlock {
        pubkey: String,
        password: crate::engine::accounts::secret::SecretText,
    },
    #[serde(rename = "account.lock")]
    AccountLock { pubkey: String },
    #[serde(rename = "account.exportEncrypted")]
    AccountExportEncrypted {
        pubkey: String,
        password: crate::engine::accounts::secret::SecretText,
        #[serde(rename = "logN")]
        log_n: Option<u8>,
    },
    #[serde(rename = "account.key")]
    AccountKey { pubkey: String },
    #[serde(rename = "account.use")]
    AccountUse { pubkey: String },
    #[serde(rename = "account.remove")]
    AccountRemove { pubkey: String },
    #[serde(rename = "media.delete")]
    MediaDelete(support::MediaDeleteRequest),
    Upload {
        server: Option<String>,
        #[serde(rename = "as")]
        account: String,
        name: String,
        mime: String,
        #[serde(skip)] // ArrayBuffer bytes stay outside JSON and logs.
        bytes: Vec<u8>,
    },
}
