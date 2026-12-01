use base64::{Engine, engine::general_purpose::STANDARD};
use lava89_protocol::{HttpAuthInput, KIND_HTTP_AUTH, http_auth_event, nostr_authorization_header};
use serde_json::Value;

#[test]
fn builds_http_auth_events() {
    let event = http_auth_event(&HttpAuthInput {
        pubkey: &"a".repeat(64),
        url: "https://media.example/upload",
        method: "post",
        payload_hash: Some("b".repeat(64).as_str()),
        now: Some(10),
    });
    assert_eq!(event.kind, KIND_HTTP_AUTH);
    assert_eq!(event.created_at, 10);
    assert_eq!(
        event.tags,
        vec![
            vec!["u".to_owned(), "https://media.example/upload".to_owned()],
            vec!["method".to_owned(), "POST".to_owned()],
            vec!["payload".to_owned(), "b".repeat(64)],
        ]
    );
}

#[test]
fn encodes_nostr_authorization_header() -> Result<(), String> {
    let event = http_auth_event(&HttpAuthInput {
        pubkey: &"a".repeat(64),
        url: "https://media.example/upload",
        method: "POST",
        payload_hash: None,
        now: Some(11),
    });
    let header = nostr_authorization_header(&event).map_err(|error| error.to_string())?;
    let encoded = header
        .strip_prefix("Nostr ")
        .ok_or_else(|| "missing prefix".to_owned())?;
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|error| error.to_string())?;
    let decoded: Value = serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
    assert_eq!(decoded["kind"], KIND_HTTP_AUTH);
    assert_eq!(decoded["content"], "");
    Ok(())
}

#[test]
fn verifies_exact_signed_requests() -> Result<(), Box<dyn std::error::Error>> {
    use lava89_protocol::nip98::{http_payload_hash, verify_http_authorization};
    use lava89_protocol::{public_key_from_secret_hex, sign_event_with_secret_hex};

    const SECRET: &str = "0000000000000000000000000000000000000000000000000000000000000001";
    const URL: &str = "https://example.com/push/subscribe";
    let key = public_key_from_secret_hex(SECRET).map_err(|_| "fixture key")?;
    let body = br#"{"endpoint":"fixture"}"#;
    let event = http_auth_event(&HttpAuthInput {
        pubkey: &key,
        url: URL,
        method: "POST",
        payload_hash: Some(&http_payload_hash(body)),
        now: Some(500),
    });
    let mut signed = sign_event_with_secret_hex(&event, SECRET).map_err(|_| "fixture signature")?;
    let header = nostr_authorization_header(&signed)?;
    assert_eq!(
        verify_http_authorization(&header, URL, "POST", body, 560),
        Some(signed.clone())
    );
    for (url, method, payload, now) in [
        (
            "https://example.com/push/subscribe?q=1",
            "POST",
            body.as_slice(),
            500,
        ),
        (URL, "DELETE", body.as_slice(), 500),
        (URL, "POST", b"other", 500),
        (URL, "POST", body.as_slice(), 561),
        (URL, "POST", body.as_slice(), 439),
    ] {
        assert!(verify_http_authorization(&header, url, method, payload, now).is_none());
    }
    signed.sig = "f".repeat(128);
    assert!(
        verify_http_authorization(
            &nostr_authorization_header(&signed)?,
            URL,
            "POST",
            body,
            500
        )
        .is_none()
    );
    Ok(())
}
