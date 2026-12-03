//! Manifest source tag validation: a NIP-34 repository address or a public git remote.
use lava89_protocol::{NostrEntity, decode_nip19};

pub(super) fn valid_source(value: &str) -> bool {
    if let Some(reference) = value.strip_prefix("nostr://") {
        return matches!(decode_nip19(reference), Some(NostrEntity::Naddr(address)) if address.kind == 30617);
    }
    if let Ok(url) = url::Url::parse(value)
        && url.host().is_some()
        && matches!(url.scheme(), "http" | "https" | "ssh" | "git")
    {
        return true;
    }
    let Some((host, path)) = value.split_once(':') else {
        return false;
    };
    let host = host.rsplit('@').next().unwrap_or_default();
    host.contains('.')
        && !path.is_empty()
        && !path.starts_with("//")
        && host
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
}
