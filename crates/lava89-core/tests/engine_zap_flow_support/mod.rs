#![allow(dead_code, clippy::unwrap_used)]
//! Signed zap receipts for the `zaps` source tests. `engine` gives chosen
//! recipients a Lightning address whose provider key is 4 (common::ready), so
//! receipts signed by key 4 can be authorized; anyone else is a claim only.
use super::common::{event, invoices, key, profile, ready, tag};
use super::engine_review_support::{accept, output};
use lava89_core::engine::{Engine, protocol as p, wire};
use lava89_nips::event::UnsignedEvent;
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

/// The recipient's real provider key in `engine`.
pub const PROVIDER: u8 = 4;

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

/// An engine whose `recipients` each have a verified Lightning provider (key 4).
pub fn engine(recipients: &[u8]) -> Engine {
    let mut e = Engine::new();
    for &r in recipients {
        profile(&mut e.store, r, &format!("user{r}@ln.test"), 1);
        ready(&e.store, &mut e.zaps.providers, r, 100);
    }
    e
}

/// A request signed by `sender`.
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
/// Each zap gets its own preimage, so its own payment hash.
pub fn receipt_with(z: &Zap, description: &str, invoice_amount: &str, signer: u8) -> NostrEvent {
    let preimage = [
        z.sender,
        z.recipient,
        (z.at % 256) as u8,
        (z.at / 256) as u8,
    ]
    .into_iter()
    .cycle()
    .take(32)
    .collect::<Vec<_>>()
    .try_into()
    .unwrap();
    let invoice = invoices::invoice_at_with_preimage(description, invoice_amount, 1, preimage);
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
/// Signed by the recipient's provider: authorized once its provider is known.
pub fn receipt(z: &Zap) -> NostrEvent {
    receipt_with(z, &request(z), &format!("lnbc{}p", z.msat * 10), PROVIDER)
}

/// Rows and the `zapEvidence` the Zaps tab receives after the engine had time
/// to run its own bounded provider checks.
pub fn flow_state(e: &mut Engine, show: &str, account: Option<u8>) -> (Vec<Value>, Value) {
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
    let mut rows = vec![];
    let mut evidence = Value::Null;
    for step in 0..60 {
        e.tick(210_001 + step);
        for out in output(&mut s, e) {
            if out["t"] == "rows" {
                rows = out["rows"].as_array().cloned().unwrap_or_default();
            }
        }
    }
    // No relay answers in these tests, so report a relay phase by hand; the
    // session attaches the tab's `zapEvidence` to it.
    let status = p::Output::Status {
        sub: "z".into(),
        state: "data".into(),
        asked_relays: 1,
        answered_relays: 1,
    };
    for out in s.output(status, e) {
        let out = serde_json::to_value(out).unwrap();
        if out["t"] == "state" {
            evidence = out["state"]["zapEvidence"].clone();
        }
    }
    (
        rows.into_iter().filter(|r| r["kind"] == "zap").collect(),
        evidence,
    )
}
pub fn flow(e: &mut Engine, show: &str, account: Option<u8>) -> Vec<Value> {
    flow_state(e, show, account).0
}
