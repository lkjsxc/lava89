use super::*;
use serde_json::Value;
#[derive(Serialize)]
pub struct HeartbeatReply {
    #[serde(skip_serializing_if = "Option::is_none")]
    probe: Option<u64>,
}
#[derive(Serialize)]
pub struct NoteOutboxReply {
    pub(super) account: String,
    pub(super) keys: Vec<String>,
    pub(super) statuses: Vec<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) admission: Option<Value>,
}
impl Output {
    pub fn heartbeat(probe: Option<u64>) -> Self {
        Self::Heartbeat(HeartbeatReply { probe })
    }
}
#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum CryptContext {
    PrivateList { sub: String, event: String },
    PrivateListEdit { req: String },
}
/// Fixed boot classification; storage error details never cross the wire.
#[derive(Serialize)]
#[serde(tag = "code", rename_all = "kebab-case")]
pub enum AccountError {
    Internal,
}
#[derive(Debug, Serialize)]
pub struct Failure {
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}
impl Failure {
    /// A failed publication. An accepted answer that a newer one beat travels
    /// as `rejected` with its finer code in `message`, as `failure` sends them.
    pub(super) fn publication(error: Option<String>) -> Self {
        match error {
            Some(code) if code == "superseded-rsvp" => Self {
                code: "rejected".into(),
                message: Some(code),
            },
            code => Self {
                code: code.unwrap_or_else(|| "rejected".into()),
                message: None,
            },
        }
    }
}
#[derive(Serialize)]
pub struct AccountReplacement {
    pub pubkey: String,
    pub token: String,
}
#[derive(Serialize)]
pub struct AccountReplacementNotice {
    pub replacement: Option<AccountReplacement>,
}
impl Session {
    /// Cache only observed relay metadata; independent dependencies are projected afresh.
    pub(super) fn relay_state(state: &Value) -> Value {
        let mut base = state.clone();
        if let Some(fields) = base.as_object_mut() {
            fields.remove("privateLists");
            fields.remove("zapEvidence");
            fields.remove("unshown");
            fields.remove("pins");
        }
        base
    }
    pub fn accepted(req: String) -> Output {
        let mut result = Self::failure(req, "internal");
        if let Output::Result { ok, error, .. } = &mut result {
            *ok = true;
            *error = None;
        }
        result
    }
    pub fn cancelled(req: String) -> Output {
        let mut result = Self::failure(req, "internal");
        if let Output::Result {
            error, cancelled, ..
        } = &mut result
        {
            *error = None;
            *cancelled = Some(true);
        }
        result
    }
    pub fn failure(req: String, code: &str) -> Output {
        let mapped = match code {
            "list-not-loaded" | "list-not-fresh" | "target-unavailable" => "not-found",
            "signer-rejected" => "signer-refused",
            "event-too-large" => "too-large",
            "invalid-account" => "signed-out",
            "no-relays" | "no-write-relays" => "no-relays",
            "stale-list" | "list-edit-pending" | "invalid-emoji" | "invalid-emoji-set"
            | "emoji-duplicate" => code,
            "invalid-relay"
            | "invalid-server"
            | "invalid-profile"
            | "profile-edit-pending"
            | "stale-profile"
            | "follow-list-newer"
            | "follow-list-smaller"
            | "rsvp-pending"
            | "stale-rsvp"
            | "poll-ended" => "rejected",
            "signed-out"
            | "account-replacement"
            | "read-only"
            | "signer-refused"
            | "signer-missing"
            | "rejected"
            | "signer-timeout"
            | "too-large"
            | "offline"
            | "not-found"
            | "cancelled"
            | "wallet-unavailable"
            | "wallet-refused"
            | "wallet-uncertain"
            | "zap-no-address"
            | "zap-endpoint-unreachable"
            | "zap-amount-refused"
            | "zap-bad-invoice"
            | "zap-invoice-refused" => code,
            "unsupported" | "upload-not-implemented" | "private-list-edit-unsupported" => {
                "unsupported"
            }
            _ => "internal",
        };
        Output::Result {
            req,
            ok: false,
            error: Some(Failure {
                code: mapped.into(),
                message: Some(code.into()),
            }),
            delivery: None,
            id: None,
            uploaded: None,
            key: None,
            encrypted_key: None,
            zap_intent: None,
            dm_draft: None,
            dm_draft_revision: None,
            dm_delivery: None,
            client_info: None,
            cancelled: None,
        }
    }
    pub fn client_info(answer: crate::engine::client_info::Answer) -> Output {
        let Some(handler) = answer.handler else {
            return Self::failure(answer.req, "not-found");
        };
        Output::Result {
            req: answer.req,
            ok: true,
            error: None,
            delivery: None,
            id: None,
            uploaded: None,
            key: None,
            encrypted_key: None,
            zap_intent: None,
            client_info: Some(handler),
            dm_draft: None,
            dm_draft_revision: None,
            dm_delivery: None,
            cancelled: None,
        }
    }
}

// Pure wire constructors used by the Worker and the native ownership fixture.
// No client ID or browser handle is encoded in a transport message.
impl Output {
    pub fn extension_sign(
        req: String,
        event: &lava89_protocol::UnsignedNostrEvent,
        action_req: Option<&str>,
        work: crate::engine::signer_orchestration::SignerWork,
        expires_at: u64,
    ) -> Self {
        Self::Sign {
            req,
            pubkey: event.pubkey.clone(),
            event: serde_json::to_string(event).unwrap_or_default(),
            action_req: action_req.map(str::to_owned),
            expires_at: Some(expires_at),
            weight: work.weight(),
        }
    }
}

pub struct ExtensionCrypt<'a> {
    pub account: &'a str,
    pub peer: &'a str,
    pub operation: &'a str,
    pub data: &'a str,
    pub read: bool,
    pub passive: bool,
    pub context: Option<CryptContext>,
}
impl ExtensionCrypt<'_> {
    pub fn output(self, req: String, expires_at: u64) -> Output {
        use crate::engine::signer_orchestration::SignerWork;
        let background = self.read && self.passive;
        let work = match (self.context.is_some(), self.read, background) {
            (true, _, _) => SignerWork::LazyList,
            (_, true, true) => SignerWork::Background,
            (_, true, false) => SignerWork::Visible,
            _ => SignerWork::UserAction,
        };
        Output::Crypt {
            req,
            expires_at: Some(expires_at),
            pubkey: self.account.into(),
            peer: self.peer.into(),
            operation: self.operation.into(),
            data: self.data.into(),
            background,
            weight: work.weight(),
            context: self.context,
        }
    }
}

impl std::fmt::Debug for Output {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Output [redacted]")
    }
}
