//! Select complete token events for rollover; never drop unselected proofs from a spent event.
use super::*;
pub struct Spend {
    pub mint: String,
    pub proofs: Vec<CashProof>,
    pub deleted: Vec<String>,
    pub amount: u64,
}
impl Ledger {
    /// Largest prefix of whole token events the bounded send selector can roll over.
    pub fn spend_capacity(&self, mint: &str) -> Result<Spend, &'static str> {
        self.spend(mint, 1, u64::MAX)
    }
    pub fn spend(&self, mint: &str, amount: u64, max_fee: u64) -> Result<Spend, &'static str> {
        if !self.configured || self.partial || !self.allowed.contains(mint) {
            return Err("conflict");
        }
        let mut deleted = self.deleted.clone();
        for token in self.tokens.values() {
            deleted.extend(token.del.iter().cloned());
        }
        let mut groups = Vec::new();
        let mut seen = BTreeSet::new();
        let mut total = 0u64;
        for (id, token) in &self.tokens {
            if deleted.contains(id)
                || token.mint != mint
                || token.unit != "sat"
                || token.proofs.is_empty()
            {
                continue;
            }
            let mut proofs = Vec::new();
            let mut sum = 0u64;
            for p in &token.proofs {
                if seen.len() >= MAX_PROOFS
                    || !p.amount.is_power_of_two()
                    || p.amount > MAX_AMOUNT
                    || p.secret.len() != 64
                    || lava89_nips::unhex::<32>(&p.secret).is_err()
                    || !receive_id(&p.id)
                    || !point(&p.c)
                    || !seen.insert(hash_to_curve(&p.secret).ok_or("invalid-event")?)
                {
                    return Err("conflict");
                }
                sum = sum.checked_add(p.amount).ok_or("limit")?;
                proofs.push(CashProof {
                    id: p.id.clone(),
                    amount: p.amount,
                    secret: p.secret.clone(),
                    c: p.c.clone(),
                    dleq: p.dleq.clone().ok_or("invalid-event")?,
                    witness: None,
                });
            }
            total = total.checked_add(sum).ok_or("limit")?;
            groups.push((sum, id.clone(), proofs));
        }
        if total < amount {
            return Err("insufficient-funds");
        }
        // Prefer fewer whole events. Fee cap is a selection buffer, not the amount
        // actually debited. If only the principal fits, actual keyset fees decide.
        groups.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        let mut result = Spend {
            mint: mint.into(),
            proofs: vec![],
            deleted: vec![],
            amount: 0,
        };
        let target = amount.saturating_add(max_fee);
        for (sum, id, proofs) in groups {
            if result.proofs.len() + proofs.len() > MAX_INPUTS {
                continue;
            }
            result.amount = result.amount.checked_add(sum).ok_or("limit")?;
            result.deleted.push(id);
            result.proofs.extend(proofs);
            if result.amount >= target {
                break;
            }
        }
        if result.amount < amount {
            return Err("limit");
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn rollover_selects_whole_events_and_preserves_others() -> Result<(), &'static str> {
        let mint = "https://mint.example";
        let mut ledger = Ledger {
            configured: true,
            allowed: BTreeSet::from([mint.into()]),
            ..Default::default()
        };
        let point = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
        for (i, amounts) in [(1u8, vec![8, 2]), (2, vec![4]), (3, vec![1])] {
            let proofs=amounts.iter().enumerate().map(|(j,amount)|json!({
                "id":"0000000000000001","amount":amount,"secret":format!("{:064x}",i as usize*10+j),
                "C":point,"dleq":{"e":"01".repeat(32),"s":"01".repeat(32),"r":"01".repeat(32)}
            })).collect::<Vec<_>>();
            ledger.token(
                format!("{i:064x}"),
                &json!({"mint":mint,"proofs":proofs}).to_string(),
            );
        }
        let chosen = ledger.spend(mint, 9, 0)?;
        assert_eq!(chosen.amount, 10);
        assert_eq!(chosen.proofs.len(), 2);
        assert_eq!(chosen.deleted, vec![format!("{:064x}", 1)]);
        assert!(matches!(
            ledger.spend(mint, 16, 0),
            Err("insufficient-funds")
        ));
        Ok(())
    }
}
