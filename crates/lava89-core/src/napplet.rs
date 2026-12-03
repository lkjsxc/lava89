//! NIP-5D manifest admission and artifact verification before any browser execution.
use lava89_protocol::{
    AddressPointer, EventPointer, NostrEntity, NostrEvent, VerificationResult, decode_nip19,
    encode_naddr, encode_nevent, is_event_id, verify_event,
};
use serde::Serialize;
use sha2::{Digest, Sha256};

pub const MANIFEST_KINDS: [u64; 3] = [5129, 15129, 35129];
pub const MAX_ARTIFACT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Fault {
    Signature,
    Manifest,
    ArtifactSize,
    ArtifactHash,
    ArtifactEncoding,
    ArtifactUnavailable,
    Busy,
}

#[derive(Serialize)]
pub struct ArtifactReply {
    pub req: String,
    #[serde(flatten)]
    pub result: ArtifactResult,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum ArtifactResult {
    Loaded {
        manifest: Box<Manifest>,
        html: String,
    },
    Failed {
        fault: Fault,
    },
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub created_at: u64,
    pub author: String,
    pub kind: u64,
    pub identifier: String,
    pub hash: String,
    pub title: Option<String>,
    pub description: String,
    pub servers: Vec<String>,
    pub required: Vec<String>,
    pub optional: Vec<String>,
    pub reference: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub share_reference: Option<String>,
    pub source: Option<String>,
    pub tags: Vec<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct BlossomSource {
    pub url: String,
    pub redirects: bool,
}

impl Manifest {
    pub fn verify_value(event: &serde_json::Value) -> Result<Self, Fault> {
        const POLICY: lava89_protocol::EventFramePolicy = lava89_protocol::EventFramePolicy {
            max_event_content_bytes: 16 * 1024,
            max_event_tags: 256,
            max_tag_fields: 32,
            max_tag_field_bytes: 2048,
        };
        let event = lava89_protocol::parse_nostr_event_value(event, Some(&POLICY))
            .map_err(|_| Fault::Manifest)?;
        Self::verify(&event)
    }

    pub fn verify(event: &NostrEvent) -> Result<Self, Fault> {
        let VerificationResult::Ok(event) = verify_event(event) else {
            return Err(Fault::Signature);
        };
        Self::from_verified(&event)
    }

    pub(crate) fn from_verified(event: &NostrEvent) -> Result<Self, Fault> {
        if !MANIFEST_KINDS.contains(&event.kind) || event.content.trim().is_empty() {
            return Err(Fault::Manifest);
        }
        let tags = |name: &str| -> Vec<&[String]> {
            event
                .tags
                .iter()
                .filter(|tag| tag.first().is_some_and(|key| key == name))
                .map(Vec::as_slice)
                .collect()
        };
        let hash = match tags("x").as_slice() {
            [[_, hash]] if is_event_id(hash) => hash.clone(),
            _ => return Err(Fault::Manifest),
        };
        let identifier = match (event.kind, tags("d").as_slice()) {
            (35129, [[_, identifier]]) if !identifier.is_empty() => identifier.clone(),
            (5129 | 15129, []) => String::new(),
            _ => return Err(Fault::Manifest),
        };
        let title = match tags("title").as_slice() {
            [[_, title]] if !title.trim().is_empty() => Some(title.clone()),
            _ => None,
        };
        let values = |name| {
            tags(name)
                .iter()
                .filter_map(|tag| match *tag {
                    [_, value] if !value.is_empty() => Some(value.clone()),
                    _ => None,
                })
                .collect()
        };
        let servers = values("server");
        let required = values("R");
        let optional = values("O");
        let topics = values("t");
        let source = match tags("source").as_slice() {
            [[_, value]] if valid_source(value) => Some(value.clone()),
            _ => None,
        };
        let reference = (event.kind != 5129)
            .then(|| AddressPointer {
                kind: event.kind,
                pubkey: event.pubkey.clone(),
                identifier: identifier.clone(),
                relays: None,
            })
            .and_then(|pointer| encode_naddr(&pointer).ok())
            .or_else(|| {
                encode_nevent(&EventPointer {
                    kind: Some(event.kind),
                    id: event.id.clone(),
                    author: Some(event.pubkey.clone()),
                    relays: None,
                })
                .ok()
            })
            .ok_or(Fault::Manifest)?;
        Ok(Self {
            id: event.id.clone(),
            created_at: event.created_at,
            author: event.pubkey.clone(),
            kind: event.kind,
            identifier,
            hash,
            title,
            description: event.content.clone(),
            servers,
            required,
            optional,
            reference,
            share_reference: None,
            source,
            tags: topics,
        })
    }

    pub fn verify_artifact(&self, bytes: Vec<u8>) -> Result<String, Fault> {
        if bytes.is_empty() || bytes.len() > MAX_ARTIFACT_BYTES {
            return Err(Fault::ArtifactSize);
        }
        if format!("{:x}", Sha256::digest(&bytes)) != self.hash {
            return Err(Fault::ArtifactHash);
        }
        String::from_utf8(bytes).map_err(|_| Fault::ArtifactEncoding)
    }

    pub fn blossom_sources(&self, configured: &[String]) -> Vec<BlossomSource> {
        let trusted: Vec<_> = configured
            .iter()
            .take(4)
            .filter_map(|server| public_origin(server))
            .collect();
        let hints = self
            .servers
            .iter()
            .take(4)
            .filter_map(|server| public_origin(server));
        let mut sources: Vec<BlossomSource> = Vec::new();
        for mut origin in hints.chain(trusted.iter().cloned()) {
            let redirects = trusted.contains(&origin);
            origin.set_path(&self.hash);
            let url = origin.to_string();
            if !sources.iter().any(|source| source.url == url) {
                sources.push(BlossomSource { url, redirects });
            }
        }
        sources
    }

    pub fn accepts_redirect(&self, target: &str) -> bool {
        public_https(target).is_some_and(|url| {
            url.path_segments()
                .and_then(Iterator::last)
                .and_then(|file| file.strip_prefix(&self.hash))
                .is_some_and(|suffix| suffix.is_empty() || suffix.starts_with('.'))
        })
    }
}

fn valid_source(value: &str) -> bool {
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

fn public_https(value: &str) -> Option<url::Url> {
    let url = lava89_protocol::valid_https_url(value)?;
    let host = url.domain()?.trim_end_matches('.');
    let special = [".localhost", ".local", ".internal", ".onion", ".home.arpa"];
    (url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.fragment().is_none()
        && host.contains('.')
        && special.iter().all(|suffix| !host.ends_with(suffix)))
    .then_some(url)
}

fn public_origin(value: &str) -> Option<url::Url> {
    public_https(value).filter(|url| url.path() == "/" && url.query().is_none())
}

#[cfg(test)]
mod tests;
