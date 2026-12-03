//! Bounded NUT-05 settlement arithmetic and recovery decisions.
pub fn melt_blank_count(input: u64, amount: u64, mint_fee: u64) -> Option<usize> {
    let maximum = input.checked_sub(amount.checked_add(mint_fee)?)?;
    let count = (u64::BITS - maximum.leading_zeros()) as usize;
    (count <= 16).then_some(count)
}
pub fn melt_fee(input: u64, amount: u64, change: u64, mint_fee: u64, reserve: u64) -> Option<u64> {
    let fee = input.checked_sub(change)?.checked_sub(amount)?;
    (mint_fee..=mint_fee.checked_add(reserve)?)
        .contains(&fee)
        .then_some(fee)
}
#[derive(Debug, PartialEq, Eq)]
pub enum MeltDisposition {
    Paid,
    Failed,
    Pending,
}
pub fn melt_disposition(state: &str, inputs: &[String]) -> Option<MeltDisposition> {
    use MeltDisposition::*;
    match state {
        "PENDING" => Some(Pending),
        "UNPAID" if !inputs.is_empty() && inputs.iter().all(|s| s == "UNSPENT") => Some(Failed),
        "UNPAID" => Some(Pending),
        "PAID" if !inputs.is_empty() && inputs.iter().all(|s| s == "SPENT") => Some(Paid),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn blanks_cover_all_change_up_to_the_bound() {
        assert_eq!(melt_blank_count(29, 21, 3), Some(3));
        assert_eq!(melt_blank_count(24, 21, 3), Some(0));
        assert_eq!(melt_blank_count(23, 21, 3), None);
        assert_eq!(melt_blank_count(65536, 0, 0), None);
        assert_eq!(melt_blank_count(65535, 0, 0), Some(16));
    }
    #[test]
    fn fees_cannot_exceed_authorized_total_or_mint_fee_floor() {
        assert_eq!(melt_fee(100, 21, 75, 3, 5), Some(4));
        assert_eq!(melt_fee(100, 21, 70, 3, 5), None);
        assert_eq!(melt_fee(100, 21, 78, 3, 5), None);
        assert_eq!(melt_fee(100, 21, 101, 3, 5), None);
        assert_eq!(melt_fee(100, 21, 71, 3, 5), Some(8));
    }
    #[test]
    fn recovery_never_releases_uncertain_inputs() {
        use MeltDisposition::*;
        let states = |s: &str| vec![s.into()];
        assert_eq!(melt_disposition("UNPAID", &states("UNSPENT")), Some(Failed));
        assert_eq!(
            melt_disposition("UNPAID", &states("PENDING")),
            Some(Pending)
        );
        assert_eq!(melt_disposition("UNPAID", &states("SPENT")), Some(Pending));
        assert_eq!(melt_disposition("UNPAID", &[]), Some(Pending));
        assert_eq!(melt_disposition("PENDING", &[]), Some(Pending));
        assert_eq!(melt_disposition("PAID", &states("SPENT")), Some(Paid));
        assert_eq!(melt_disposition("PAID", &states("UNSPENT")), None);
        assert_eq!(melt_disposition("UNKNOWN", &[]), None);
    }
}
