use super::edit::Label;
use crate::engine::wire::actions::Action;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Command {
    Stage {
        req: String,
        action: Action,
    },
    Cancel {
        req: String,
    },
    Flush,
    Retry {
        req: String,
        #[serde(rename = "as")]
        account: String,
        id: String,
    },
}

#[derive(Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum Update {
    Snapshot {
        hold: bool,
    },
    Pending {
        req: String,
        account: String,
        deadline: u64,
        label: Label,
    },
    Sending {
        req: String,
    },
    Cancelled {
        req: String,
    },
    Superseded {
        req: String,
    },
}
