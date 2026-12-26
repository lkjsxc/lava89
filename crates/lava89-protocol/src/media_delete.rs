//! Strict single-origin media deletion; no upload fallback or delegated authority.
use crate::{NostrTag, UnsignedNostrEvent, is_lower_hex, nip98};
use url::Url;

pub fn valid_hash(hash: &str) -> bool {
    hash.len() == 64 && is_lower_hex(hash)
}

pub fn media_url(value: &str) -> Option<Url> {
    let url = Url::parse(value).ok()?;
    (value.len() <= 2048
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && url.scheme() == "https")
        .then_some(url)
}

pub fn host_label(url: &Url) -> String {
    url[url::Position::BeforeHost..url::Position::AfterPort].to_owned()
}

pub fn canonical_hash(url: &Url) -> Option<&str> {
    let name = url.path().rsplit('/').next()?;
    let (hash, ext) = name.split_once('.').unwrap_or((name, ""));
    (valid_hash(hash)
        && (name == hash
            || (!ext.is_empty()
                && ext.len() <= 16
                && ext.bytes().all(|b| b.is_ascii_alphanumeric()))))
    .then_some(hash)
}

/// Multiple matching imeta hashes must agree, including with the canonical path.
/// A converted file goes by `ox`, the hash NIP-96 deletes by, unless its path names `x`.
pub fn row_hash(tags: &[NostrTag], url: &str) -> Option<String> {
    let parsed = media_url(url)?;
    let path = canonical_hash(&parsed);
    let mut hash = path.map(str::to_owned);
    let field = format!("url {url}");
    for tag in tags
        .iter()
        .filter(|t| t.first().is_some_and(|s| s == "imeta") && t.contains(&field))
    {
        let original = tag
            .iter()
            .filter_map(|s| s.strip_prefix("ox "))
            .any(|ox| path.is_none_or(|p| p == ox));
        let field = if original { "ox " } else { "x " };
        for x in tag.iter().filter_map(|s| s.strip_prefix(field)) {
            if !valid_hash(x) || hash.as_deref().is_some_and(|h| h != x) {
                return None;
            }
            hash = Some(x.to_owned());
        }
    }
    hash
}

pub fn blossom_target(url: &Url, hash: &str) -> Option<String> {
    if canonical_hash(url)? != hash {
        return None;
    }
    let prefix = url.path().rsplit_once('/')?.0;
    Some(format!(
        "{}{prefix}/{hash}",
        url.origin().ascii_serialization()
    ))
}

pub fn known_nip96(url: &Url) -> bool {
    matches!(url.host_str(), Some("nostr.build" | "nostrcheck.me"))
}

/// A configured path must contain the selected URL (not just share a hostname).
pub fn matches_server(url: &Url, server: &str) -> bool {
    let Some(server) = media_url(server) else {
        return false;
    };
    let prefix = server.path().trim_end_matches('/');
    url.origin() == server.origin()
        && (url.path() == prefix
            || url
                .path()
                .strip_prefix(prefix)
                .is_some_and(|p| p.starts_with('/')))
}

/// No delegation, different origin, query, or fragment in the API endpoint.
pub fn nip96_target(media: &Url, api: &str, hash: &str) -> Option<String> {
    let api = media_url(api)?;
    if api.origin() != media.origin() || api.query().is_some() || !valid_hash(hash) {
        return None;
    }
    Some(format!(
        "{}{}/{hash}",
        api.origin().ascii_serialization(),
        api.path().trim_end_matches('/')
    ))
}

pub fn auth(
    pubkey: String,
    at: u64,
    target: &str,
    hash: &str,
    blossom: bool,
) -> UnsignedNostrEvent {
    if !blossom {
        return nip98::http_auth_event(&nip98::HttpAuthInput {
            pubkey: &pubkey,
            url: target,
            method: "DELETE",
            payload_hash: None,
            now: Some(at),
        });
    }
    UnsignedNostrEvent {
        pubkey,
        created_at: at,
        kind: 24242,
        content: String::new(),
        tags: vec![
            vec!["t".into(), "delete".into()],
            vec!["x".into(), hash.into()],
            vec!["expiration".into(), at.saturating_add(300).to_string()],
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn media_delete_targets_and_auth() -> Result<(), &'static str> {
        let h = "a".repeat(64);
        let u = media_url(&format!("https://example.test/prefix/{h}.png?size=1"))
            .ok_or("missing valid media URL")?;
        let target = blossom_target(&u, &h).ok_or("missing Blossom target")?;
        assert_eq!(target, format!("https://example.test/prefix/{h}"));
        assert!(blossom_target(&u, &"b".repeat(64)).is_none());
        let opaque = media_url("https://example.test/picture.png").ok_or("missing opaque URL")?;
        assert!(blossom_target(&opaque, &h).is_none());
        assert!(nip96_target(&u, "https://other.test/api", &h).is_none());
        assert!(media_url("http://example.test/x").is_none());
        assert!(media_url("https://name@example.test/x").is_none());
        assert!(matches_server(&u, "https://example.test/prefix"));
        assert!(!matches_server(&u, "https://example.test/pre"));
        let a = auth("pubkey".into(), 10, &target, &h, true);
        assert_eq!(a.kind, 24242);
        assert_eq!(
            a.tags,
            vec![
                vec!["t".to_owned(), "delete".into()],
                vec!["x".into(), h.clone()],
                vec!["expiration".into(), "310".into()]
            ]
        );
        let target =
            nip96_target(&u, "https://example.test/api/", &h).ok_or("missing NIP-96 target")?;
        assert_eq!(target, format!("https://example.test/api/{h}"));
        let a = auth("pubkey".into(), 10, &target, &h, false);
        assert_eq!(a.kind, 27235);
        assert_eq!(
            a.tags,
            vec![
                vec!["u".to_owned(), target],
                vec!["method".into(), "DELETE".into()]
            ]
        );
        Ok(())
    }
    #[test]
    fn media_delete_hash_conflicts() {
        let h = "a".repeat(64);
        let u = format!("https://example.test/{h}.png");
        let tag = |x: &str| vec!["imeta".into(), format!("url {u}"), format!("x {x}")];
        assert_eq!(row_hash(&[], &u), Some(h.clone()));
        assert_eq!(row_hash(&[tag(&h)], &u), Some(h.clone()));
        assert_eq!(row_hash(&[tag(&h), tag(&"b".repeat(64))], &u), None);
        assert_eq!(row_hash(&[tag("bad")], &u), None);
        let u = "https://example.test/opaque";
        assert_eq!(
            row_hash(
                &[vec!["imeta".into(), format!("url {u}"), format!("x {h}")]],
                u
            ),
            Some(h)
        );
    }
}
