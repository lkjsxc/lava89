use super::*;
use crate::keys::SecretKey;

fn retained(cache: &VerificationCache) -> usize {
    let hot = cache.authors.iter().filter(|a| a.table.is_some()).count();
    cache.authors.capacity() * size_of::<Author>()
        + (hot + usize::from(cache.generator.is_some())) * PublicComb::BYTES
}

#[test]
fn repeated_authors_share_the_budget_without_churning() -> Result<()> {
    let mut cache = VerificationCache::default();
    let mut fixtures = Vec::new();
    for i in 1..=16 {
        let key = SecretKey::from_bytes([i; 32])?;
        fixtures.push((key.public_bytes(), key.sign(b"event", &[0; 32])?));
    }
    for _ in 0..=PROMOTE {
        for (pk, sig) in &fixtures {
            cache.verify(pk, b"event", sig)?;
        }
    }
    assert!(cache.generator.is_some());
    assert_eq!(cache.authors.len(), fixtures.len());
    assert!(cache.authors.iter().all(|a| a.table.is_some()));
    let before = retained(&cache);
    for (pk, sig) in &fixtures {
        assert!(cache.verify(pk, b"invalid", sig).is_err());
        cache.verify(pk, b"event", sig)?;
    }
    assert_eq!(before, retained(&cache));
    assert!(before <= VerificationCache::DEFAULT_BYTES);
    Ok(())
}

#[test]
fn new_authors_displace_old_tables_within_the_point_budget() -> Result<()> {
    let key = k256::schnorr::SigningKey::from_bytes(&[1; 32]).map_err(|_| Error::Key)?;
    for bytes in [
        0,
        PublicComb::BYTES * 2,
        64 * 1024,
        VerificationCache::DEFAULT_BYTES,
    ] {
        let mut cache = VerificationCache::with_byte_budget(bytes);
        // Synthetic public IDs exercise bookkeeping without signing thousands of fixtures.
        for n in 0..4096u32 {
            let mut id = [0; 32];
            id[..4].copy_from_slice(&n.to_le_bytes());
            let repeats = if !(64..4032).contains(&n) { 12 } else { 1 };
            for _ in 0..repeats {
                let index = cache.authors.iter().position(|a| a.bytes == id);
                let cold = index.is_none_or(|i| cache.authors[i].table.is_none());
                cache.record(&id, index, cold.then_some(*key.verifying_key()));
            }
            assert!(retained(&cache) <= bytes);
            if n == 4031 && cache.tables > 0 {
                assert!(
                    cache
                        .authors
                        .iter()
                        .filter(|a| a.table.is_some())
                        .all(|a| a.bytes[1] == 0)
                );
            }
        }
        assert_eq!(
            cache.authors.iter().filter(|a| a.table.is_some()).count(),
            cache.tables
        );
        assert!(
            cache
                .authors
                .iter()
                .filter(|a| a.table.is_some())
                .all(|a| a.bytes[1] == 15)
        );
        if cache.tables == 0 {
            assert_eq!(retained(&cache), 0);
        } else {
            assert_eq!(cache.authors.len(), cache.tracked);
        }
    }
    Ok(())
}

#[test]
fn zero_budget_keeps_verdicts_and_never_allocates_tables() -> Result<()> {
    let key = SecretKey::from_bytes([7; 32])?;
    let sig = key.sign(b"event", &[0; 32])?;
    let mut cache = VerificationCache::with_byte_budget(0);
    for _ in 0..=PROMOTE {
        cache.verify(&key.public_bytes(), b"event", &sig)?;
        assert!(cache.verify(&key.public_bytes(), b"other", &sig).is_err());
    }
    assert_eq!(retained(&cache), 0);
    Ok(())
}
