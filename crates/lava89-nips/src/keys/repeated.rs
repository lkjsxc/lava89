//! Bounded, engine-owned tables for repeatedly authenticated authors.
use super::public_comb::PublicComb;
use crate::{Error, Result};
use k256::schnorr::{Signature, VerifyingKey};

const PROMOTE: u8 = 6;

struct Author {
    bytes: [u8; 32],
    hits: u8,
    table: Option<PublicComb>,
}

/// Public BIP-340 verification state for one incoming event stream.
pub struct VerificationCache {
    generator: Option<PublicComb>,
    authors: Vec<Author>,
    tracked: usize,
    tables: usize,
    clock: usize,
}

impl Default for VerificationCache {
    fn default() -> Self {
        Self::with_byte_budget(Self::DEFAULT_BYTES)
    }
}

impl VerificationCache {
    /// Retained heap budget for a default relay ingestion engine.
    pub const DEFAULT_BYTES: usize = 512 * 1024;
    /// Cap linear lookup work even for callers requesting an oversized cache.
    pub const MAX_BYTES: usize = 8 * 1024 * 1024;

    /// Budget retained heap storage, including spare identifier slots and the
    /// shared generator. Small budgets fall back to ordinary verification.
    /// Fixed object headers and temporary verification scratch are separate.
    pub fn with_byte_budget(bytes: usize) -> Self {
        let bytes = bytes.min(Self::MAX_BYTES);
        // Reserve a small fraction for identifiers. This keeps several
        // candidates per table without linear scans of a full table's slack.
        let identifiers = bytes / 64;
        let tables = ((bytes - identifiers) / PublicComb::BYTES).saturating_sub(1);
        let tracked = identifiers / size_of::<Author>();
        Self {
            generator: None,
            authors: Vec::new(),
            tracked,
            tables,
            clock: 0,
        }
    }

    fn record(&mut self, bytes: &[u8; 32], index: Option<usize>, key: Option<VerifyingKey>) {
        if self.tables == 0 {
            return;
        }
        self.clock += 1;
        // Age popularity so a new feed can displace previously frequent authors.
        if self.clock >= (self.tables * usize::from(PROMOTE)).max(256) {
            self.clock = 0;
            for author in &mut self.authors {
                author.hits /= 2;
            }
        }
        let Some(index) = index else {
            if self.authors.len() == self.tracked {
                let Some((victim, _)) = self
                    .authors
                    .iter()
                    .enumerate()
                    .filter(|(_, author)| author.table.is_none())
                    .min_by_key(|(_, author)| author.hits)
                else {
                    return;
                };
                self.authors.swap_remove(victim);
            } else if self.authors.len() == self.authors.capacity() {
                let additional = self
                    .authors
                    .len()
                    .max(1)
                    .min(self.tracked - self.authors.len());
                if self.authors.try_reserve_exact(additional).is_err() {
                    return;
                }
            }
            self.authors.push(Author {
                bytes: *bytes,
                hits: 1,
                table: None,
            });
            return;
        };
        let hits = self.authors[index].hits.saturating_add(1);
        self.authors[index].hits = hits;
        let Some(key) = key.filter(|_| hits >= PROMOTE) else {
            return;
        };
        let hot = self
            .authors
            .iter()
            .enumerate()
            .filter(|(_, author)| author.table.is_some());
        if hot.clone().count() == self.tables {
            let Some((victim, _)) = hot
                .min_by_key(|(_, author)| author.hits)
                .filter(|(_, author)| hits > author.hits.saturating_add(1))
            else {
                return;
            };
            self.authors[victim].table = None;
        }
        self.authors[index].table = Some(PublicComb::for_author(key));
    }
    /// Verify public inputs and retain precomputation for frequent authenticated authors.
    pub fn verify(&mut self, pk: &[u8; 32], msg: &[u8], signature: &[u8; 64]) -> Result<()> {
        let index = self.authors.iter().position(|author| author.bytes == *pk);
        let key = if let Some(table) = index.and_then(|i| self.authors[i].table.as_ref()) {
            let sig = Signature::try_from(signature.as_slice()).map_err(|_| Error::Signature)?;
            let generator = self.generator.get_or_insert_with(PublicComb::generator);
            if !table.verify(generator, pk, msg, &sig) {
                return Err(Error::Signature);
            }
            None
        } else {
            Some(super::verified_key(pk, msg, signature)?)
        };
        self.record(pk, index, key);
        Ok(())
    }
}

#[cfg(test)]
#[path = "repeated_test.rs"]
mod tests;
