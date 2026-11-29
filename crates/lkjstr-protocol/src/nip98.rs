use std::time::{SystemTime, UNIX_EPOCH};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::{
    KIND_HTTP_AUTH, NostrEvent, NostrTag, ProtocolError, UnsignedNostrEvent, VerificationResult,
    parse_nostr_event_value, verify_event,
};

pub struct HttpAuthInput<'a> {
    pub pubkey: &'a str,
    pub url: &'a str,
    pub method: &'a str,
    pub payload_hash: Option<&'a str>,
    pub now: Option<u64>,
}

pub fn http_auth_event(input: &HttpAuthInput<'_>) -> UnsignedNostrEvent {
    let mut tags: Vec<NostrTag> = vec![
        vec!["u".to_owned(), input.url.to_owned()],
        vec!["method".to_owned(), input.method.to_ascii_uppercase()],
    ];
    if let Some(payload_hash) = input.payload_hash {
        tags.push(vec!["payload".to_owned(), payload_hash.to_owned()]);
    }
    UnsignedNostrEvent {
        pubkey: input.pubkey.to_owned(),
        created_at: input.now.unwrap_or_else(unix_now),
        kind: KIND_HTTP_AUTH,
        tags,
        content: String::new(),
    }
}

pub fn nostr_authorization_header<T: Serialize>(event: &T) -> Result<String, ProtocolError> {
    let text =
        serde_json::to_string(event).map_err(|error| ProtocolError::Json(error.to_string()))?;
    Ok(format!("Nostr {}", STANDARD.encode(text.as_bytes())))
}

pub fn http_payload_hash(payload: &[u8]) -> String {
    format!("{:x}", Sha256::digest(payload))
}

pub fn verify_http_authorization(
    header: &str,
    url: &str,
    method: &str,
    payload: &[u8],
    now: u64,
) -> Option<NostrEvent> {
    let encoded = header.strip_prefix("Nostr ")?;
    if encoded.len() > 4096 {
        return None;
    }
    let value = serde_json::from_slice(&STANDARD.decode(encoded).ok()?).ok()?;
    let event = parse_nostr_event_value(&value, None).ok()?;
    let one = |name: &str, expected: &str| {
        let mut tags = event
            .tags
            .iter()
            .filter(|tag| tag.first().is_some_and(|key| key == name));
        tags.next()
            .is_some_and(|tag| tag.len() == 2 && tag[1] == expected)
            && tags.next().is_none()
    };
    if event.kind != KIND_HTTP_AUTH
        || !event.content.is_empty()
        || event.created_at.abs_diff(now) > 60
        || !one("u", url)
        || !one("method", method)
        || !one("payload", &http_payload_hash(payload))
    {
        return None;
    }
    match verify_event(&event) {
        VerificationResult::Ok(event) => Some(event),
        VerificationResult::Err { .. } => None,
    }
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_secs())
}
