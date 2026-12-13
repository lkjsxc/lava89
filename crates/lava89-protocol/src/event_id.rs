use crate::{NostrEvent, NostrTag, ProtocolError, UnsignedNostrEvent, bytes_to_hex};
use serde::Serialize;
use sha2::{Digest, Sha256};

// NIP-01 signs this array in order. Borrow the same fields for signing and verification.
fn payload<'a>(
    pubkey: &'a str,
    created_at: u64,
    kind: u64,
    tags: &'a [NostrTag],
    content: &'a str,
) -> impl Serialize + 'a {
    (0u8, pubkey, created_at, kind, tags, content)
}

fn unsigned(event: &UnsignedNostrEvent) -> impl Serialize + '_ {
    payload(
        &event.pubkey,
        event.created_at,
        event.kind,
        &event.tags,
        &event.content,
    )
}

pub fn serialize_event(event: &UnsignedNostrEvent) -> Result<String, ProtocolError> {
    serde_json::to_string(&unsigned(event)).map_err(|error| ProtocolError::Json(error.to_string()))
}

fn hash(fields: impl Serialize) -> Result<String, ProtocolError> {
    let mut digest = Sha256::new();
    serde_json::to_writer(&mut digest, &fields)
        .map_err(|error| ProtocolError::Json(error.to_string()))?;
    Ok(bytes_to_hex(&digest.finalize()))
}

pub fn compute_event_id(event: &UnsignedNostrEvent) -> Result<String, ProtocolError> {
    hash(unsigned(event))
}

pub(crate) fn signed_payload_id(event: &NostrEvent) -> Result<String, ProtocolError> {
    hash(payload(
        &event.pubkey,
        event.created_at,
        event.kind,
        &event.tags,
        &event.content,
    ))
}
