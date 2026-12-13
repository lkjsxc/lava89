//! Keep a value-based NIP-01 oracle independent of the borrowed serializer.
#![allow(clippy::expect_used)]
use lava89_protocol::{
    EventVerifier, NostrEvent, UnsignedNostrEvent, VerificationCode, VerificationResult,
    bytes_to_hex, compute_event_id, generate_secret_key, public_key_from_secret, serialize_event,
    sign_schnorr_hex, verify_event, verify_schnorr_hex,
};
use serde_json::json;
use sha2::{Digest, Sha256};

fn reference(event: &UnsignedNostrEvent) -> String {
    json!([
        0,
        event.pubkey,
        event.created_at,
        event.kind,
        event.tags,
        event.content
    ])
    .to_string()
}

fn compare(verifier: &mut EventVerifier, event: &NostrEvent, id: &str) {
    let expected = if id != event.id {
        VerificationResult::Err {
            code: VerificationCode::IdMismatch,
            message: "event id does not match payload".into(),
        }
    } else if !verify_schnorr_hex(&event.sig, id, &event.pubkey) {
        VerificationResult::Err {
            code: VerificationCode::BadSignature,
            message: "event signature is invalid".into(),
        }
    } else {
        VerificationResult::Ok(event.clone())
    };
    assert_eq!(verify_event(event), expected);
    assert_eq!(verifier.verify(event), expected);
    let verdict = match expected {
        VerificationResult::Ok(_) => Ok(()),
        VerificationResult::Err { code, .. } => Err(code),
    };
    assert_eq!(verifier.verify_ref(event), verdict);
}

#[test]
fn canonical_bytes_digest_and_verdict_match_the_value_serializer() {
    let key = generate_secret_key();
    let pubkey = public_key_from_secret(&key).expect("fixture author");
    let mut verifier = EventVerifier::default();
    let repeated = vec!["t".to_owned(), "雪\n\"\\\u{0000}".to_owned(), "".to_owned()];
    let controls: String = (0..=31).map(char::from).collect();
    for (created_at, kind, tags, content) in [
        (0, 0, vec![], String::new()),
        (
            1,
            1,
            vec![vec![], vec![String::new()]],
            "日本語 🪻 e\u{301} / \" \\".into(),
        ),
        (
            1 << 53,
            1,
            vec![repeated.clone(), vec![], repeated.clone()],
            controls,
        ),
        (
            u64::MAX,
            u64::MAX,
            vec![repeated; 256],
            "\u{2028}\u{2029}\t\r\n".repeat(1024),
        ),
    ] {
        let unsigned = UnsignedNostrEvent {
            pubkey: pubkey.clone(),
            created_at,
            kind,
            tags,
            content,
        };
        let old = reference(&unsigned);
        assert_eq!(
            serialize_event(&unsigned)
                .expect("canonical JSON")
                .as_bytes(),
            old.as_bytes()
        );
        let digest = Sha256::digest(old.as_bytes());
        let id = bytes_to_hex(&digest);
        assert_eq!(compute_event_id(&unsigned).expect("canonical ID"), id);
        let mut event = NostrEvent {
            id: id.clone(),
            pubkey: unsigned.pubkey,
            created_at,
            kind,
            tags: unsigned.tags,
            content: unsigned.content,
            sig: sign_schnorr_hex(&id, &key).expect("signature"),
        };
        compare(&mut verifier, &event, &id);
        let other = lava89_nips::keys::SecretKey::from_bytes(*key.as_bytes()).expect("fixture");
        let sig = bytes_to_hex(&other.sign(&digest, &[1; 32]).expect("second signature"));
        assert_ne!(sig, event.sig);
        event.sig = sig;
        compare(&mut verifier, &event, &id);
        event.id = id.to_ascii_uppercase();
        compare(&mut verifier, &event, &id);
        event.id = id.clone();
        event.sig = "0".repeat(128);
        compare(&mut verifier, &event, &id);
        // A changed payload and bad signature must still fail the ID check first.
        event.content.push('!');
        let changed = UnsignedNostrEvent {
            pubkey: event.pubkey.clone(),
            created_at,
            kind,
            tags: event.tags.clone(),
            content: event.content.clone(),
        };
        compare(
            &mut verifier,
            &event,
            &bytes_to_hex(&Sha256::digest(reference(&changed).as_bytes())),
        );
    }
}
