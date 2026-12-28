use serde::Deserialize;

#[derive(Debug, Deserialize)]
pub struct SignedHandoff {
    pub unsigned: String,
    pub signed: String,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "k", rename_all = "camelCase")]
pub enum Publish {
    Applet {
        kind: u16,
        content: String,
        tags: Vec<Vec<String>>,
    },
    CustomFeed {
        identifier: String,
        title: String,
        feed: serde_json::Value,
    },
    Note {
        draft: Box<Draft>,
        #[serde(rename = "noteKey")]
        note_key: Option<String>,
        handoff: Option<SignedHandoff>,
    },
    Repost {
        id: String,
    },
    Reaction {
        id: String,
        emoji: String,
        url: Option<String>,
        address: Option<String>,
    },
    NappletReaction {
        target: super::napplet_reaction::NappletTarget,
        emoji: String,
        url: Option<String>,
        address: Option<String>,
    },
    NappletUnreact {
        ids: Vec<String>,
    },
    /// The reader's NIP-52 answer to the retained calendar event at `address`.
    Rsvp {
        address: String,
        status: String,
    },
    /// The reader's NIP-88 vote: ids of the poll's options.
    Vote {
        id: String,
        options: Vec<String>,
    },
    Delete {
        id: String,
        of: Option<String>,
        emoji: Option<String>,
        url: Option<String>,
    },
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mention {
    pub start: usize,
    pub end: usize,
    pub pubkey: String,
    pub label: String,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub mentions: Option<Vec<Mention>>,
    pub text: String,
    pub channel: Option<String>,
    /// NIP-53 chat (kind 1311) for the activity at this 30311 coordinate.
    pub live: Option<String>,
    pub long_form: Option<LongForm>,
    pub reply_to: Option<String>,
    pub quote: Option<String>,
    pub media: Option<Vec<Uploaded>>,
    pub cw: Option<String>,
    pub emoji: Option<Vec<Emoji>>,
}
#[derive(Clone, Debug, Deserialize)]
pub struct Uploaded {
    pub url: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub mime: String,
    pub w: Option<u32>,
    pub h: Option<u32>,
    pub sha256: Option<String>,
    pub ox: Option<String>,
    pub alt: Option<String>,
}
#[derive(Clone, Debug, Deserialize)]
pub struct Emoji {
    pub code: String,
    pub url: String,
    pub address: Option<String>,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LongForm {
    pub identifier: String,
    pub title: Option<String>,
    pub summary: Option<String>,
    pub image: Option<String>,
    /// Milliseconds: the first publication, kept when an article is edited.
    pub published_at: Option<u64>,
    #[serde(default)]
    pub topics: Vec<String>,
    /// Kind 30024 instead of 30023.
    #[serde(default)]
    pub draft: bool,
}
