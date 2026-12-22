//! Inert external post data. The preview host normalizes provider responses before serialization.
use serde::{Deserialize, Serialize};
use url::Url;

pub const RESPONSE_LIMIT: usize = 32 * 1024;
pub const CONTENT_TTL_MS: u64 = 15 * 60 * 1000;
pub const MISSING_TTL_MS: u64 = 5 * 60 * 1000;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    X,
    Bluesky,
    Mastodon,
    YouTube,
    Niconico,
    Vimeo,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalPost {
    pub provider: Provider,
    pub url: String,
    #[serde(flatten)]
    pub state: State,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum State {
    Loading,
    Ready(Post),
    Partial(Post),
    Unavailable,
    Restricted,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Post {
    pub content: Content,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quote: Option<Content>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to_url: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Content {
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<Author>,
    pub text: Vec<Text>,
    pub media: Vec<Media>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<u64>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Author {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub handle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Text {
    Text { text: String },
    Link { text: String, url: String },
    Mention { text: String, url: String },
    Hashtag { text: String, url: String },
}

impl Text {
    pub fn label(&self) -> &str {
        match self {
            Self::Text { text }
            | Self::Link { text, .. }
            | Self::Mention { text, .. }
            | Self::Hashtag { text, .. } => text,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaKind {
    Image,
    Video,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Media {
    pub kind: MediaKind,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt: Option<String>,
}

/// Both aliases name the same public status. The id is the lookup and cache key.
pub struct XStatus<'a> {
    pub id: &'a str,
    pub handle: Option<&'a str>,
}

impl<'a> XStatus<'a> {
    pub fn from_url(url: &'a Url) -> Option<Self> {
        if !matches!(
            url.host_str()?,
            "x.com" | "www.x.com" | "twitter.com" | "www.twitter.com"
        ) || !matches!(url.scheme(), "http" | "https")
            || url.port().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return None;
        }
        let mut path = url.path_segments()?;
        let account = path.next()?;
        let mut route = path.next()?;
        if account == "i" && route == "web" {
            route = path.next()?;
        }
        let id = x_id(path.next()?)?;
        let handle = if account == "i" {
            None
        } else {
            Some(x_handle(account)?)
        };
        (route == "status").then_some(Self { id, handle })
    }

    pub fn canonical(&self) -> String {
        format!(
            "https://x.com/{}/status/{}",
            self.handle.unwrap_or("i/web"),
            self.id
        )
    }

    pub fn state(&self, state: State) -> ExternalPost {
        ExternalPost {
            provider: Provider::X,
            url: self.canonical(),
            state,
        }
    }
}

pub fn x_id(id: &str) -> Option<&str> {
    (id.as_bytes()
        .first()
        .is_some_and(|byte| matches!(byte, b'1'..=b'9'))
        && id.parse::<u64>().is_ok()
        && id.bytes().all(|byte| byte.is_ascii_digit()))
    .then_some(id)
}

pub fn x_handle(handle: &str) -> Option<&str> {
    (!handle.is_empty()
        && handle.len() <= 15
        && handle
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_'))
    .then_some(handle)
}
