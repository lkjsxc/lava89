use crate::{NostrEvent, UnsignedNostrEvent, compute_event_id};

#[derive(Debug, Clone, Eq, PartialEq)]
pub enum VerificationCode {
    IdMismatch,
    BadSignature,
}

#[derive(Debug, Clone, Eq, PartialEq)]
pub enum VerificationResult {
    Ok(NostrEvent),
    Err {
        code: VerificationCode,
        message: String,
    },
}

/// Bounded public point tables for the lifetime of one relay ingestion engine.
#[derive(Default)]
pub struct EventVerifier(lava89_nips::keys::VerificationCache);

impl EventVerifier {
    pub fn verify(&mut self, event: &NostrEvent) -> VerificationResult {
        authenticate(event, |pk, msg, sig| self.0.verify(pk, msg, sig))
    }
}

pub fn verify_event(event: &NostrEvent) -> VerificationResult {
    authenticate(event, lava89_nips::keys::verify)
}

fn authenticate(
    event: &NostrEvent,
    check: impl FnOnce(&[u8; 32], &[u8], &[u8; 64]) -> lava89_nips::Result<()>,
) -> VerificationResult {
    let unsigned = UnsignedNostrEvent {
        pubkey: event.pubkey.clone(),
        created_at: event.created_at,
        kind: event.kind,
        tags: event.tags.clone(),
        content: event.content.clone(),
    };
    let Ok(id) = compute_event_id(&unsigned) else {
        return VerificationResult::Err {
            code: VerificationCode::IdMismatch,
            message: "event id does not match payload".to_owned(),
        };
    };
    if id != event.id {
        return VerificationResult::Err {
            code: VerificationCode::IdMismatch,
            message: "event id does not match payload".to_owned(),
        };
    }
    if !crate::crypto::verify_schnorr_hex_with(&event.sig, &event.id, &event.pubkey, check) {
        return VerificationResult::Err {
            code: VerificationCode::BadSignature,
            message: "event signature is invalid".to_owned(),
        };
    }
    VerificationResult::Ok(event.clone())
}
