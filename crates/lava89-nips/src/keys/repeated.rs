//! Bounded, engine-owned tables for repeatedly authenticated authors.
use super::public_comb::PublicComb;
use crate::{Error, Result};
use k256::schnorr::{Signature, VerifyingKey};

// Per verifier, retain at most 64 public identifiers, eight 256-point author
// tables, and one shared generator table. The Worker releases all on teardown.
const TRACKED: usize = 64;
const TABLES: usize = 8;
const PROMOTE: u8 = 6;

struct Author {
    bytes: [u8; 32],
    hits: u8,
    table: Option<PublicComb>,
}

/// Public BIP-340 verification state for one incoming event stream.
#[derive(Default)]
pub struct VerificationCache {
    generator: Option<PublicComb>,
    authors: Vec<Author>,
    clock: u8,
}

impl VerificationCache {
    fn record(&mut self, bytes: &[u8; 32], index: Option<usize>, key: Option<VerifyingKey>) {
        self.clock = self.clock.wrapping_add(1);
        // Age popularity so a new feed can displace previously frequent authors.
        if self.clock == 0 {
            for author in &mut self.authors {
                author.hits /= 2;
            }
        }
        let Some(index) = index else {
            if self.authors.len() == TRACKED
                && let Some((victim, _)) = self
                    .authors
                    .iter()
                    .enumerate()
                    .filter(|(_, author)| author.table.is_none())
                    .min_by_key(|(_, author)| author.hits)
            {
                self.authors.swap_remove(victim);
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
        if hot.clone().count() == TABLES {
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
mod tests {
    use super::*;

    #[test]
    fn new_authors_displace_old_tables_within_the_point_budget() -> Result<()> {
        let mut cache = VerificationCache::default();
        let key = k256::schnorr::SigningKey::from_bytes(&[1; 32]).map_err(|_| Error::Key)?;
        // Eviction operates on public identifiers and counts. Reuse a point to
        // exercise that policy without generating a large set of signatures.
        for epoch in 0..3 {
            for author in 0..72 {
                let bytes = [epoch * 72 + author; 32];
                for _ in 0..12 {
                    let index = cache.authors.iter().position(|entry| entry.bytes == bytes);
                    let cold = index.is_none_or(|i| cache.authors[i].table.is_none());
                    cache.record(&bytes, index, cold.then_some(*key.verifying_key()));
                    assert!(cache.authors.len() <= TRACKED);
                    assert!(
                        cache
                            .authors
                            .iter()
                            .filter(|entry| entry.table.is_some())
                            .count()
                            <= TABLES
                    );
                }
            }
        }
        assert_eq!(cache.authors.len(), TRACKED);
        assert_eq!(
            cache
                .authors
                .iter()
                .filter(|entry| entry.table.is_some())
                .count(),
            TABLES
        );
        assert!(
            cache
                .authors
                .iter()
                .filter(|entry| entry.table.is_some())
                .all(|entry| entry.bytes[0] >= 144)
        );
        Ok(())
    }
}
