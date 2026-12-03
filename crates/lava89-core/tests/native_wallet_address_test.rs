#![allow(clippy::unwrap_used)]
use lava89_core::engine::native_wallet::address::{provider, target};
use lava89_nips::keys::SecretKey;
use serde_json::json;
#[path = "../../lava89-nips/tests/common/invoices.rs"]
mod invoices;

fn key(byte: u8) -> SecretKey {
    SecretKey::from_bytes([byte; 32]).unwrap()
}
fn tag(values: &[&str]) -> Vec<String> {
    values.iter().map(|s| (*s).into()).collect()
}

#[test]
fn exact_amount_and_original_metadata_bytes() {
    let address = "alice@example.com";
    let endpoint = target(address).unwrap();
    let metadata = "[[\"text/plain\", \"Wallet fixture\"]]";
    let a = provider(
        address,
        &endpoint,
        &json!({
            "tag": "payRequest", "callback": "https://example.com/callback", "minSendable": 1,
            "maxSendable": 100000, "metadata": metadata,
        }),
        1,
    )
    .unwrap();
    let pr = invoices::invoice_at(metadata, "lnbc210000p", 12345);
    assert_eq!(a.invoice(&json!({"pr":pr}), 21).unwrap(), pr);
    assert_eq!(a.invoice(&json!({"pr":pr}), 22), Err("address-mismatch"));
    let canonical = "[[\"text/plain\",\"Wallet fixture\"]]";
    let wrong_hash = invoices::invoice_at(canonical, "lnbc210000p", 12345);
    assert_eq!(
        a.invoice(&json!({"pr":wrong_hash}), 21),
        Err("address-mismatch")
    );
    let wrong_msat = invoices::invoice_at(metadata, "lnbc210010p", 12345);
    assert_eq!(
        a.invoice(&json!({"pr":wrong_msat}), 21),
        Err("address-mismatch")
    );
}
