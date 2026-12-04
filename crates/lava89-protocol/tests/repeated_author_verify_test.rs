//! Exercise the wire parser, canonical ID and public signature check together.
use lava89_protocol::{
    EventTemplate, EventVerifier, NostrEvent, UnsignedNostrEvent, VerificationResult,
    compute_event_id, finalize_event, parse_nostr_event_value, parse_secret_key_hex,
};
use serde_json::{Value, json};
use std::time::Instant;

const FIELD: &str = "fffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2f";
const ORDER: &str = "fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141";
const HALF_ORDER: &str = "7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0";

fn verify_wire(verifier: &mut EventVerifier, value: &Value) -> bool {
    parse_nostr_event_value(value, None)
        .is_ok_and(|event| matches!(verifier.verify(&event), VerificationResult::Ok(_)))
}

fn with_key(event: &Value, pk: &str) -> Result<Value, String> {
    let mut changed = event.clone();
    changed["pubkey"] = json!(pk);
    let payload: UnsignedNostrEvent =
        serde_json::from_value(changed.clone()).map_err(|e| e.to_string())?;
    changed["id"] = json!(compute_event_id(&payload).map_err(|e| e.to_string())?);
    Ok(changed)
}

fn changed(value: &Value, field: &str, text: &str) -> Value {
    let mut event = value.clone();
    event[field] = json!(text);
    event
}

fn signed_feed() -> Result<Vec<NostrEvent>, String> {
    let keys: Vec<_> = (1..=48)
        .map(|i| parse_secret_key_hex(&format!("{i:064x}")).ok_or("fixture scalar"))
        .collect::<Result<_, _>>()?;
    (0..320u64)
        .map(|i| {
            let rank = match i % 4 {
                0 | 1 => (i % 3) as usize,
                2 => (i % 13) as usize,
                _ => ((i / 4) % 48) as usize,
            };
            let template = EventTemplate {
                pubkey: None,
                created_at: i,
                kind: 1,
                tags: vec![vec!["t".into(), "fixture".into()]],
                content: format!("signed\n日本語 {i}"),
            };
            finalize_event(&template, &keys[rank]).map_err(|e| format!("{e:?}"))
        })
        .collect()
}

#[test]
fn mixed_feed_and_wire_verdicts() -> Result<(), String> {
    let feed = signed_feed()?;
    let mut verifier = EventVerifier::default();
    let start = Instant::now();
    for event in &feed {
        assert!(matches!(verifier.verify(event), VerificationResult::Ok(_)));
    }
    println!(
        "native verification of {} fresh repeated-author events took {:?}",
        feed.len(),
        start.elapsed()
    );
    for (index, event) in feed.iter().enumerate() {
        let mut candidate = event.clone();
        let valid = index % 7 != 0;
        if !valid {
            candidate
                .sig
                .clone_from(&feed[(index + 1) % feed.len()].sig);
        }
        let outcome = verifier.verify(&candidate);
        assert_eq!(outcome, lava89_protocol::verify_event(&candidate));
        assert_eq!(matches!(outcome, VerificationResult::Ok(_)), valid);
    }
    let event = &feed[0];
    let wire = json!(event);
    let high = feed
        .iter()
        .find(|e| &e.sig[64..] > HALF_ORDER)
        .ok_or("missing high s")?;
    let other = feed
        .iter()
        .find(|e| e.pubkey != event.pubkey)
        .ok_or("missing other author")?;
    let cases = [
        ("valid", wire.clone(), true),
        ("high s", json!(high), true),
        ("bad ID", changed(&wire, "id", &other.id), false),
        (
            "changed body",
            changed(&wire, "content", "different"),
            false,
        ),
        ("bad signature", changed(&wire, "sig", &other.sig), false),
        ("wrong key", with_key(&wire, &other.pubkey)?, false),
        ("off curve", with_key(&wire, &"0".repeat(64))?, false),
        ("key equals p", with_key(&wire, FIELD)?, false),
        (
            "r equals p",
            changed(&wire, "sig", &format!("{FIELD}{}", &event.sig[64..])),
            false,
        ),
        (
            "s equals n",
            changed(&wire, "sig", &format!("{}{ORDER}", &event.sig[..64])),
            false,
        ),
        (
            "zero s",
            changed(&wire, "sig", &format!("{}{:064}", &event.sig[..64], 0)),
            false,
        ),
        (
            "uppercase sig",
            changed(&wire, "sig", &event.sig.to_ascii_uppercase()),
            false,
        ),
        ("short sig", changed(&wire, "sig", &event.sig[2..]), false),
        (
            "nonhex key",
            changed(&wire, "pubkey", &"g".repeat(64)),
            false,
        ),
    ];
    for (label, value, want) in cases {
        assert_eq!(verify_wire(&mut verifier, &value), want, "{label}");
    }
    Ok(())
}
