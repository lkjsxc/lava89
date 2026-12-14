//! Every draft-specific command names the account that owns its key.
use serde::Deserialize;
#[derive(Deserialize)]
pub struct Query {
    pub account: String,
    pub keys: Vec<String>,
}
#[derive(Deserialize)]
pub struct Draft {
    pub account: String,
    pub key: String,
}
#[derive(Deserialize)]
pub struct Wake {
    pub account: Option<String>,
    pub key: Option<String>,
    #[serde(default)]
    pub online: bool,
}
