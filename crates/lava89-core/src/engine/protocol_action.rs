use super::RelayEntry;
use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentTarget {
    pub parent_id: String,
    pub context_token: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Publish {
        kind: String,
        content: String,
        target: Option<String>,
        #[serde(default)]
        tags: Vec<Vec<String>>,
    },
    Comment {
        target: CommentTarget,
        content: String,
        tags: Vec<Vec<String>>,
    },
    ChannelJoin {
        id: String,
        on: bool,
    },
    ChannelSave {
        id: Option<String>,
        channel: serde_json::Value,
    },
    Follow {
        pubkey: String,
        value: bool,
    },
    Petname {
        pubkey: String,
        name: String,
    },
    Mute {
        kind: String,
        target: String,
        value: bool,
    },
    MutePrepared {
        base: Option<String>,
        tags: Vec<Vec<String>>,
        content: String,
    },
    Bookmark {
        id: String,
        value: bool,
    },
    Pin {
        id: String,
        value: bool,
    },
    EmojiEdit {
        change: super::super::emoji_edit::Change,
        on: bool,
    },
    EmojiSet {
        change: super::super::emoji_home::Mutation,
    },
    EmojiRetry {
        id: String,
    },
    #[serde(rename = "profile.save")]
    ProfileSave {
        content: String,
    },
    #[serde(rename = "relays.save")]
    RelaysSave {
        relays: Vec<RelayEntry>,
    },
    ServersSave {
        servers: Vec<String>,
    },
    Upload {
        url: String,
        bytes: Vec<u8>,
        mime: String,
    },
}
