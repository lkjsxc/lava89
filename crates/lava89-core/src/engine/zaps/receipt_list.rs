//! Only provider-authorized, globally deduplicated payments become people rows.
use super::{Sender, Target, Total, TrustedReceipt};
use serde::{Deserialize, Serialize};

pub const MAX_ROWS: usize = 200;
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptCursor {
    pub at: u64,
    pub id: String,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Verification {
    ProviderAuthorized,
    /// The recipient's wallet server could not be asked, so nobody vouches for it.
    Unverified,
    Ecash,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptRow {
    pub id: String,
    #[serde(serialize_with = "super::millis")]
    pub created_at: u64,
    pub target: Target,
    pub sender: Sender,
    pub recipient: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    pub amount_msat: String,
    pub verification: Verification,
    pub recipient_profile: String,
    pub provider_endpoint: String,
    #[serde(serialize_with = "super::millis")]
    pub provider_observed_at: u64,
    #[serde(serialize_with = "super::millis")]
    pub verified_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payment_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<serde_json::Value>,
}
impl ReceiptRow {
    pub(super) fn for_list(value: &TrustedReceipt, store: &crate::store::Store) -> Self {
        let mut row = Self::from(value);
        row.payment_hash = Some(value.payment_hash.clone());
        if let Some(request) = value.request(store) {
            row.request_id = Some(request.id);
            if !matches!(value.payer, Sender::Private) && !request.data.content.is_empty() {
                row.comment = Some(request.data.content.chars().take(4096).collect());
            }
        }
        if let Sender::Public { pubkey } = &value.payer {
            row.author = Some(super::public_author(store, pubkey));
        }
        row
    }
}
impl From<&TrustedReceipt> for ReceiptRow {
    fn from(value: &TrustedReceipt) -> Self {
        Self {
            id: value.id.clone(),
            created_at: value.created_at,
            target: value.target.clone(),
            sender: value.payer.clone(),
            recipient: value.recipient.clone(),
            provider: Some(value.provider.clone()),
            amount_msat: value.amount_msat.to_string(),
            verification: Verification::ProviderAuthorized,
            recipient_profile: value.proof.profile.clone(),
            provider_endpoint: value.proof.endpoint.clone(),
            provider_observed_at: value.provider_observed_at,
            verified_at: value.verified_at,
            payment_hash: None,
            request_id: None,
            comment: None,
            author: None,
        }
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptPage {
    pub target: Target,
    pub rows: Vec<ReceiptRow>,
    pub total: Total,
    /// A cursor only paginates retained verified receipts, not the entire network.
    pub cursor: Option<ReceiptCursor>,
    pub more: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub matching: Vec<ReceiptRow>,
}
