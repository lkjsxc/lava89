use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Selection {
    Reactors {
        id: String,
        account: Option<String>,
    },
    Reposters {
        id: String,
        account: Option<String>,
    },
    Following {
        account: String,
    },
    #[serde(rename = "article-picks")]
    ArticlePicks {
        account: String,
    },
    #[serde(rename = "napplet-picks")]
    NappletPicks {
        account: String,
    },
}
/// Exclusive group position: newest first, target key ascending at equal seconds.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Cursor {
    pub at: u64,
    pub key: String,
}
#[derive(Clone, Debug, Deserialize)]
pub struct Known {
    pub key: String,
    pub at: u64,
    pub others: usize,
    #[serde(default)]
    pub actors: Vec<String>,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub anchor: crate::engine::wire::queries::Anchor,
    pub before: usize,
    pub after: usize,
    pub head_through: Option<String>,
}
#[derive(Clone, Debug, Deserialize)]
pub struct Request {
    #[serde(flatten)]
    pub selection: Selection,
    #[serde(default)]
    pub offset: usize,
    pub limit: Option<usize>,
    pub cursor: Option<Cursor>,
    pub window: Option<Window>,
    #[serde(default)]
    pub known: Vec<Known>,
    #[serde(default)]
    pub fetch: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    #[serde(skip)]
    pub client: u64,
    pub req: String,
    pub rows: Vec<Value>,
    pub next: Option<usize>,
    pub pending: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<Cursor>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub updates: Vec<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window: Option<Value>,
}
