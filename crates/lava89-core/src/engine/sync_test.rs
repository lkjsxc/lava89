use super::*;
#[test]
fn self_encrypted_content_rejects_other_key() {
    use lava89_nips::{keys::SecretKey, nip44};
    let owner = SecretKey::from_bytes([1; 32]).unwrap();
    let other = SecretKey::from_bytes([2; 32]).unwrap();
    let own = nip44::conversation_key(&owner, &owner.public_bytes()).unwrap();
    let wrong = nip44::conversation_key(&other, &owner.public_bytes()).unwrap();
    let encrypted = nip44::encrypt("private layout", &own, &[3; 32]).unwrap();
    assert_eq!(nip44::decrypt(&encrypted, &own).unwrap(), "private layout");
    assert!(nip44::decrypt(&encrypted, &wrong).is_err());
}
#[test]
fn canonical_hash_and_rate_limit() {
    let mut ledger = Ledger::default();
    let a = "account";
    let tag = "lava89:wm:wide";
    let first = hash(&canonical(&serde_json::json!({"b":2,"a":1})));
    assert_eq!(first, hash(&canonical(&serde_json::json!({"a":1,"b":2}))));
    assert!(ledger.admit(a, tag, first, 0).is_ok());
    ledger.sent(a, tag, first);
    assert_eq!(ledger.admit(a, tag, first, 60000), Err("unchanged"));
    assert_eq!(ledger.admit(a, tag, [9; 32], 59999), Err("rate-limited"));
    assert!(ledger.admit(a, tag, [9; 32], 60000).is_ok());
    assert!(ledger.admit(a, "lava89:wm:phone", [9; 32], 1).is_ok());
    assert!(ledger.first_oversized(a, tag));
    assert!(!ledger.first_oversized(a, tag));
    assert!(valid_tag(tag));
    assert!(!valid_tag("lava89:wm:wide:extra"));
}
