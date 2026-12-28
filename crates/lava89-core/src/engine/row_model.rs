use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Author {
    pub pubkey: String,
    pub profile_id: Option<String>,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile_name: Option<String>,
    pub picture: Option<String>,
    pub nip05: Option<String>,
    pub nip05_verified: bool,
    pub name_segments: Vec<NameSegment>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Segment {
    Text {
        text: String,
    },
    Link {
        url: String,
    },
    Ref {
        bech32: String,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        covered: bool,
    },
    /// A reference written without `nostr:`, kept as its author wrote it.
    Written {
        text: String,
    },
    ProfileQuote {
        bech32: String,
    },
    Hashtag {
        tag: String,
    },
    Mention {
        author: Author,
    },
    Emoji {
        code: String,
        url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        address: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        set: Option<String>,
    },
    Media {
        url: String,
        kind: String,
        width: Option<u32>,
        height: Option<u32>,
        alt: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sha256: Option<String>,
    },
    Quote {
        id: String,
        row: Option<Box<Row>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reference: Option<String>,
    },
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub id: String,
    pub author: Author,
    pub created_at: u64,
    pub kind: u64,
    pub content: Vec<Segment>,
    pub reply: Option<Context>,
    /// The view's reposters, latest first, each with the exact signed repost that names them.
    pub reposts: Vec<Reposter>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reposted_at: Option<u64>,
    /// Placement time in seconds, set only by the absolute-window projection.
    #[serde(skip)]
    pub window_reading_at: Option<u64>,
    pub warning: Option<String>,
    pub counts: Counts,
    pub reactions: Vec<Reaction>,
    pub own: Own,
    /// The votes on a poll. A feed sends a row again only when its Row differs, so they belong here.
    #[serde(skip)]
    pub(in crate::engine) tally: Option<super::polls::Tally>,
    pub hidden_reason: Option<super::visibility::Reason>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Reposter {
    pub author: Author,
    /// Event id of this actor's latest eligible repost; actions and times read this event.
    pub act: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Context {
    pub id: String,
    pub author: Option<Author>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Counts {
    pub replies: usize,
    pub reposts: usize,
    pub reactions: usize,
    pub partial: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Reaction {
    pub content: String,
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub address: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub set: Option<String>,
    pub count: usize,
    pub mine: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Own {
    pub reposted: bool,
    pub bookmarked: bool,
    #[serde(default)]
    pub pinned: bool,
    pub muted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum NameSegment {
    Text {
        text: String,
    },
    Emoji {
        code: String,
        url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        address: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        set: Option<String>,
    },
}
