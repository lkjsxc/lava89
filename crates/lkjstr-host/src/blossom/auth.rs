use super::{Failure, hash_valid};
use axum::http::{HeaderMap, StatusCode, header};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use lkjstr_protocol::{EventFramePolicy, VerificationResult, parse_nostr_event_json, verify_event};

pub const OWNER: &str = "040abd2000fac6d8e996693064edb89d58e132dfe553d295e36dff829e92cb38";
pub const PUBLISHER: &str = "a2c653944a1d07ebb161f690c1463f3605fbe29f354b7024a93d06d867c5bb84";
pub const DOMAIN: &str = "blossom.lkjsxc.com";

pub fn one<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    let mut values = headers.get_all(name).iter();
    let value = values.next()?.to_str().ok()?;
    values.next().is_none().then_some(value)
}

pub fn authorize(headers: &HeaderMap, now: u64, allow: &[&str]) -> Result<String, Failure> {
    let invalid = Failure(
        StatusCode::UNAUTHORIZED,
        "Invalid Nostr upload authorization",
    );
    let encoded = one(headers, header::AUTHORIZATION.as_str())
        .and_then(|value| value.strip_prefix("Nostr "))
        .filter(|value| value.len() <= 8192)
        .ok_or(invalid)?;
    let decoded = STANDARD.decode(encoded).map_err(|_| invalid)?;
    let json = std::str::from_utf8(&decoded).map_err(|_| invalid)?;
    let event = parse_nostr_event_json(
        json,
        Some(&EventFramePolicy {
            max_event_content_bytes: 1024,
            max_event_tags: 32,
            max_tag_fields: 8,
            max_tag_field_bytes: 1024,
        }),
    )
    .map_err(|_| invalid)?;
    let unique = |name: &str| -> Option<&str> {
        let mut tags = event
            .tags
            .iter()
            .filter(|t| t.first().is_some_and(|k| k == name));
        let t = tags.next()?;
        (t.len() == 2 && tags.next().is_none()).then(|| t[1].as_str())
    };
    let x = unique("x").filter(|x| hash_valid(x)).ok_or(invalid)?;
    let expires = unique("expiration")
        .and_then(|value| value.parse::<u64>().ok())
        .ok_or(invalid)?;
    let servers: Vec<_> = event
        .tags
        .iter()
        .filter(|t| t.first().is_some_and(|k| k == "server"))
        .collect();
    if event.kind != 24242
        || unique("t") != Some("upload")
        || event.created_at > now.saturating_add(60)
        || expires <= now
        || expires <= event.created_at
        || (!servers.is_empty() && !servers.iter().any(|t| t.len() == 2 && t[1] == DOMAIN))
    {
        return Err(invalid);
    }
    // Reject by key before expensive verification, but never admit an unsigned claim.
    if !allow.contains(&event.pubkey.as_str()) {
        return Err(Failure(
            StatusCode::FORBIDDEN,
            "Uploader is not allowlisted",
        ));
    }
    if !matches!(verify_event(&event), VerificationResult::Ok(_)) {
        return Err(invalid);
    }
    Ok(x.to_owned())
}
