//! Validate optional provider-supplied invoice success actions.
use super::{Failure, Result, SuccessAction};
use serde_json::Value;

pub(super) fn success(value: &Value, callback: &str) -> Result<SuccessAction> {
    let limited = |key| -> Result<String> {
        let text = value
            .get(key)
            .and_then(Value::as_str)
            .ok_or(Failure::Rejected)?;
        if text.chars().count() > 144 {
            return Err(Failure::TooLarge);
        }
        Ok(text.to_owned())
    };
    match value.get("tag").and_then(Value::as_str) {
        Some("message") => Ok(SuccessAction::Message {
            message: limited("message")?,
        }),
        Some("url") => {
            let description = limited("description")?;
            let url = super::super::url::https(
                value
                    .get("url")
                    .and_then(Value::as_str)
                    .ok_or(Failure::Rejected)?,
            )?;
            let callback = super::super::url::https(callback)?;
            if url.host_str() != callback.host_str() {
                return Err(Failure::Rejected);
            }
            Ok(SuccessAction::Url {
                description,
                url: url.to_string(),
            })
        }
        _ => Err(Failure::Unsupported),
    }
}
