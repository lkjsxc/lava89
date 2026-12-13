#![allow(dead_code, clippy::unwrap_used)]
//! Signed zap receipts for the `zaps` source tests, without any provider.
use super::common::{event, invoices, key, tag};
use super::engine_review_support::{accept, output};
use lava89_core::engine::{Engine, wire};
use lava89_nips::event::UnsignedEvent;
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

pub struct Zap<'a> {
    pub sender: u8,
    pub recipient: u8,
    pub note: Option<&'a str>,
    pub msat: u64,
    pub comment: &'a str,
    pub anon: bool,
    pub at: u64,
}
impl Default for Zap<'_> {
    fn default() -> Self {
        Self {
            sender: 1,
            recipient: 2,
            note: None,
            msat: 21_000,
            comment: "great",
            anon: false,
            at: 100,
        }
    }
}

/// A request signed by `sender`, embedded in a receipt signed by key 9 (the claimed provider).
pub fn request(z: &Zap) -> String {
    let mut tags = vec![
        tag(&["p", &key(z.recipient).public_key()]),
        tag(&["amount", &z.msat.to_string()]),
        tag(&["relays", "wss://relay.test"]),
    ];
    if let Some(id) = z.note {
        tags.push(tag(&["e", id]));
    }
    if z.anon {
        tags.push(tag(&["anon"]));
    }
    UnsignedEvent::new(key(z.sender).public_key(), z.at - 1, 9734, tags, z.comment)
        .sign(&key(z.sender), &[z.sender; 32])
        .unwrap()
        .to_json()
        .unwrap()
}
pub fn receipt_with(z: &Zap, description: &str, invoice_amount: &str, signer: u8) -> NostrEvent {
    let invoice = invoices::invoice(description, invoice_amount, false);
    let mut tags = vec![
        tag(&["p", &key(z.recipient).public_key()]),
        tag(&["bolt11", &invoice]),
        tag(&["description", description]),
    ];
    if !z.anon {
        tags.push(tag(&["P", &key(z.sender).public_key()]));
    }
    if let Some(id) = z.note {
        tags.push(tag(&["e", id]));
    }
    event(signer, 9735, tags, "", z.at)
}
/// The invoice fixture reuses one payment hash; a distinct signer per receipt
/// keeps them distinct payments (a_republished_receipt_counts_once relies on it).
pub fn receipt(z: &Zap) -> NostrEvent {
    let signer = 10 + (z.at % 100) as u8;
    receipt_with(z, &request(z), &format!("lnbc{}p", z.msat * 10), signer)
}
pub fn flow(e: &mut Engine, show: &str, account: Option<u8>) -> Vec<Value> {
    let mut s = wire::Session::default();
    let mut query = json!({"source":"zaps","show":show});
    if let Some(a) = account {
        query["account"] = json!(key(a).public_key());
    }
    accept(
        &mut s,
        e,
        json!({"t":"open","sub":"z","query":query}),
        210_000,
    );
    accept(
        &mut s,
        e,
        json!({"t":"window","sub":"z","anchor":"top","before":0,"after":50}),
        210_000,
    );
    // Receipts are checked a few per tick for visible flows; then rows follow.
    for step in 0..40 {
        e.tick(210_001 + step);
    }
    let mut rows = vec![];
    for out in output(&mut s, e) {
        if out["t"] == "rows" {
            rows = out["rows"].as_array().cloned().unwrap_or_default();
        }
    }
    rows.into_iter().filter(|r| r["kind"] == "zap").collect()
}
