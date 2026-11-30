//! NIP-5D manifest admission and artifact verification before any browser execution.
use lkjstr_protocol::{NostrEvent, VerificationResult, is_event_id, verify_event};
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
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub author: String,
    pub kind: u64,
    pub identifier: String,
    pub hash: String,
    pub title: Option<String>,
    pub description: String,
    pub servers: Vec<String>,
    pub required: Vec<String>,
    pub optional: Vec<String>,
}

impl Manifest {
    pub fn verify(event: &NostrEvent) -> Result<Self, Fault> {
        let VerificationResult::Ok(event) = verify_event(event) else {
            return Err(Fault::Signature);
        };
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
        Ok(Self {
            id: event.id,
            author: event.pubkey,
            kind: event.kind,
            identifier,
            hash,
            title,
            description: event.content,
            servers,
            required,
            optional,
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
}

#[cfg(test)]
mod tests;
