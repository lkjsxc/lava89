use serde::Deserialize;

#[derive(Clone, Copy, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PushMode {
    Save,
    Remove,
    Test,
}

impl PushMode {
    pub fn request(self, body: &str) -> Result<(&'static str, &'static str), &'static str> {
        if body.is_empty() || body.len() > 4096 {
            return Err("too-large");
        }
        Ok(match self {
            Self::Save => ("POST", "/push/subscribe"),
            Self::Remove => ("DELETE", "/push/subscribe"),
            Self::Test => ("POST", "/push/test"),
        })
    }
}

#[derive(Debug, Deserialize)]
pub struct RelayEntry {
    pub url: String,
    pub read: bool,
    pub write: bool,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "k", rename_all = "camelCase")]
pub enum MuteTarget {
    Person { pubkey: String },
    Word { word: String },
    Hashtag { tag: String },
    Thread { id: String },
}

#[derive(Deserialize)]
pub struct MediaDeleteRequest {
    #[serde(rename = "as")]
    pub account: String,
    pub url: String,
    pub sha256: Option<String>,
}

impl std::fmt::Debug for super::Action {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Action [redacted]")
    }
}

#[derive(Deserialize)]
pub struct Follow {
    #[serde(rename = "as")]
    pub account: String,
    pub pubkey: String,
    pub on: bool,
}
#[derive(Deserialize)]
pub struct FollowMany {
    #[serde(rename = "as")]
    pub account: String,
    #[serde(flatten)]
    pub selection: crate::engine::protocol::FollowSelection,
}
#[derive(Deserialize)]
pub struct Petname {
    #[serde(rename = "as")]
    pub account: String,
    pub pubkey: String,
    pub name: String,
}
