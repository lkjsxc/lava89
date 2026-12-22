//! One-use wallet payment grants, independent of the browser.

/// An invoice that at most one transmitted wallet command may carry.
pub(crate) struct Grant(Option<String>);

impl Grant {
    pub(crate) fn new(invoice: String) -> Self {
        Self(Some(invoice))
    }

    pub(crate) fn take(&mut self) -> Option<String> {
        self.0.take()
    }

    /// `wallet-unavailable` means the command never left this device, so the
    /// reader may try again. Every other failure keeps the grant consumed.
    pub(crate) fn failed(&mut self, invoice: String, code: &str) {
        if code == "wallet-unavailable" {
            self.0 = Some(invoice);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Grant;

    #[test]
    fn only_an_unsent_payment_can_be_tried_again() {
        let mut grant = Grant::new("lnbc210n1".into());
        assert_eq!(grant.take().as_deref(), Some("lnbc210n1"));
        assert_eq!(grant.take(), None);
        grant.failed("lnbc210n1".into(), "wallet-unavailable");
        assert_eq!(grant.take().as_deref(), Some("lnbc210n1"));
        for code in ["wallet-uncertain", "wallet-refused", "rejected"] {
            grant.failed("lnbc210n1".into(), code);
            assert_eq!(grant.take(), None, "{code}");
        }
    }
}
