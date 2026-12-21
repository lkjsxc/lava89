use crate::{NostrEvent, event_id::signed_payload_id};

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
    pub fn with_byte_budget(bytes: usize) -> Self {
        Self(lava89_nips::keys::VerificationCache::with_byte_budget(
            bytes,
        ))
    }

    pub fn verify(&mut self, event: &NostrEvent) -> VerificationResult {
        owned_result(event, self.verify_ref(event))
    }

    /// The engine already owns the candidate and only needs the verdict.
    #[doc(hidden)]
    pub fn verify_ref(&mut self, event: &NostrEvent) -> Result<(), VerificationCode> {
        authenticate(event, |pk, msg, sig| self.0.verify(pk, msg, sig))
    }
}

pub fn verify_event(event: &NostrEvent) -> VerificationResult {
    owned_result(event, authenticate(event, lava89_nips::keys::verify))
}

fn owned_result(event: &NostrEvent, verdict: Result<(), VerificationCode>) -> VerificationResult {
    match verdict {
        Ok(()) => VerificationResult::Ok(event.clone()),
        Err(code) => {
            let message = match code {
                VerificationCode::IdMismatch => "event id does not match payload",
                VerificationCode::BadSignature => "event signature is invalid",
            };
            VerificationResult::Err {
                code,
                message: message.to_owned(),
            }
        }
    }
}

fn authenticate(
    event: &NostrEvent,
    check: impl FnOnce(&[u8; 32], &[u8], &[u8; 64]) -> lava89_nips::Result<()>,
) -> Result<(), VerificationCode> {
    let id = signed_payload_id(event).map_err(|_| VerificationCode::IdMismatch)?;
    if id != event.id {
        return Err(VerificationCode::IdMismatch);
    }
    if !crate::crypto::verify_schnorr_hex_with(&event.sig, &event.id, &event.pubkey, check) {
        return Err(VerificationCode::BadSignature);
    }
    Ok(())
}
