#![allow(clippy::unwrap_used)]
use super::common;
use common::*;
use lava89_core::{engine::zaps::*, store::Store};
use std::sync::Arc;

#[test]
fn authenticated_receipt_uses_signed_sender_and_invoice_amount() {
    let (mut store, providers, value) = setup();
    let prepared = prepared(&store, &providers, &value, 100);
    let mut raw = common::receipt(&prepared, 110);
    raw.tags.push(tag(&["amount", "9000000000000000"]));
    raw = event(4, 9735, raw.tags, "", 110);
    store.insert(raw.clone(), None);
    let proof = providers.get(&store, &key(2).public_key(), 110).unwrap();
    let result = lava89_core::engine::zaps::receipt(&store, &raw, proof, 110).unwrap();
    assert_eq!(result.sender, key(1).public_key());
    assert_eq!(result.amount_msat, 21_000);
    assert_eq!(result.comment(&store).as_deref(), Some("signed comment"));
}
#[test]
fn forged_provider_and_changed_description_cannot_attribute_a_sender() {
    let (store, providers, value) = setup();
    let prepared = prepared(&store, &providers, &value, 100);
    let raw = common::receipt(&prepared, 110);
    let proof = providers.get(&store, &key(2).public_key(), 110).unwrap();
    let forged = event(5, 9735, raw.tags.clone(), "", 110);
    assert_eq!(
        lava89_core::engine::zaps::receipt(&store, &forged, proof.clone(), 110),
        Err(Failure::Untrusted)
    );
    let mut tags = raw.tags;
    let words = &mut tags.iter_mut().find(|t| t[0] == "description").unwrap()[1];
    *words = words.replace("signed comment", "forged comment");
    let tampered = event(4, 9735, tags, "", 110);
    assert_eq!(
        lava89_core::engine::zaps::receipt(&store, &tampered, proof, 110),
        Err(Failure::Rejected)
    );
}
/// NIP-57 only recommends that the invoice commit to the request; in a sample of 24,492 public receipts 9,121 did not.
#[test]
fn a_provider_authorizes_a_signed_request_its_invoice_does_not_commit_to() {
    let (store, providers, value) = setup();
    let raw = common::receipt(&prepared(&store, &providers, &value, 100), 110);
    let proof = providers.get(&store, &key(2).public_key(), 110).unwrap();
    let mut tags = raw.tags;
    tags.iter_mut().find(|t| t[0] == "description").unwrap()[1].push(' ');
    let raw = event(4, 9735, tags, "", 110);
    let zap = lava89_core::engine::zaps::receipt(&store, &raw, proof, 110).unwrap();
    assert_eq!(zap.sender, key(1).public_key());
    assert_eq!(zap.amount_msat, 21_000);
}
/// 5,592 of the same receipts carry something other than an LNURL in `lnurl`, mostly a Lightning address.
#[test]
fn an_lnurl_tag_refuses_a_receipt_only_when_it_names_another_endpoint() {
    let (store, providers, value) = setup();
    let proof = providers.get(&store, &key(2).public_key(), 110).unwrap();
    for (tag, expected) in [
        ("alice@ln.test", None),
        ("https://ln.test/.well-known/lnurlp/alice", None),
        ("https://ln.test/.well-known/lnurlp/Alice", None),
        ("", None),
        ("lnurl1broken", None),
        ("mallory@ln.test", Some(Failure::Untrusted)),
        ("https://ln.test/other", Some(Failure::Untrusted)),
    ] {
        let mut prepared = prepared(&store, &providers, &value, 100);
        let tags = &mut prepared.event.tags;
        tags.iter_mut().find(|t| t[0] == "lnurl").unwrap()[1] = tag.into();
        let raw = common::receipt(&prepared, 110);
        let result = lava89_core::engine::zaps::receipt(&store, &raw, proof.clone(), 110);
        assert_eq!(result.err(), expected, "{tag}");
    }
}
#[test]
fn a_repeated_kind_tag_must_name_the_zapped_kind_once() {
    let (store, providers, value) = setup();
    let proof = providers.get(&store, &key(2).public_key(), 110).unwrap();
    for (kinds, expected) in [
        (["1", "1"], None),
        (["30023", "1"], None),
        (["7", "9735"], Some(Failure::Rejected)),
    ] {
        let mut prepared = prepared(&store, &providers, &value, 100);
        prepared.event.tags.retain(|t| t[0] != "k");
        prepared.event.tags.extend(kinds.map(|k| tag(&["k", k])));
        let raw = common::receipt(&prepared, 110);
        let result = lava89_core::engine::zaps::receipt(&store, &raw, proof.clone(), 110);
        assert_eq!(result.err(), expected, "{kinds:?}");
    }
}
#[test]
fn recipient_must_be_authorized_by_the_original_signed_target_split() {
    let (mut store, providers, value) = setup();
    let mut prepared = prepared(&store, &providers, &value, 100);
    // The attacker controls a signed request and its own invoice, but the note
    // author never selected the attacker's key as a split recipient.
    profile(&mut store, 3, "mallory@ln.test", 1);
    let bound = binding(&store, &key(3).public_key()).unwrap();
    let proof = Arc::new(provider(bound.clone(), &response(&bound, 4), 100).unwrap());
    prepared.provider = (*proof).clone();
    for tag in &mut prepared.event.tags {
        if tag[0] == "p" {
            tag[1] = key(3).public_key();
        }
        if tag[0] == "lnurl" {
            tag[1] = bound.lnurl.clone();
        }
    }
    let raw = common::receipt(&prepared, 110);
    assert_eq!(
        lava89_core::engine::zaps::receipt(&store, &raw, proof, 110),
        Err(Failure::Rejected)
    );
}
#[test]
fn old_receipts_keep_invoice_expiry_but_require_fresh_provider_and_profile() {
    let (mut store, providers, value) = setup();
    let prepared = prepared(&store, &providers, &value, 100);
    let raw = common::receipt(&prepared, 110);
    let old = providers.get(&store, &key(2).public_key(), 110).unwrap();
    assert_eq!(
        lava89_core::engine::zaps::receipt(&store, &raw, old, 700),
        Err(Failure::Expired)
    );
    let bound = binding(&store, &key(2).public_key()).unwrap();
    let fresh = Arc::new(provider(bound.clone(), &response(&bound, 4), 10_000).unwrap());
    assert!(lava89_core::engine::zaps::receipt(&store, &raw, fresh.clone(), 10_000).is_ok());
    profile(&mut store, 2, "alice@elsewhere.test", 2);
    assert_eq!(
        lava89_core::engine::zaps::receipt(&store, &raw, fresh, 10_000),
        Err(Failure::Stale)
    );
}
fn zapping(prepared: &PreparedRequest, name: &str, value: &str) -> lava89_protocol::NostrEvent {
    let mut prepared = prepared.clone();
    prepared
        .event
        .tags
        .retain(|t| !matches!(t[0].as_str(), "e" | "a" | "k"));
    prepared.event.tags.push(tag(&[name, value]));
    common::receipt(&prepared, 110)
}
#[test]
fn a_payment_stands_before_the_event_it_names_is_here() {
    let (store, providers, value) = setup();
    let prepared = prepared(&store, &providers, &value, 100);
    let proof = providers.get(&store, &key(2).public_key(), 110).unwrap();
    let id = "11".repeat(32);
    let address = format!("30311:{}:stream", key(2).public_key());
    for (raw, target) in [
        (zapping(&prepared, "e", &id), Target::Event { id }),
        (
            zapping(&prepared, "a", &address),
            Target::Address { address },
        ),
    ] {
        let zap = lava89_core::engine::zaps::receipt(&store, &raw, proof.clone(), 110).unwrap();
        assert_eq!(zap.target, target);
        assert_eq!(zap.amount_msat, 21_000);
    }
}
/// The split is on the event, so it can only be checked when that arrives. No total counts the payment before.
#[test]
fn a_zap_shown_before_its_note_is_checked_when_the_note_arrives() {
    for honest in [true, false] {
        let (mut store, providers, value) = setup();
        let paid = if honest { 2 } else { 3 };
        let split = tag(&["zap", &key(paid).public_key(), ""]);
        let note = event(2, 1, vec![split], "split", 5);
        let target = Target::Event {
            id: note.id.clone(),
        };
        let raw = zapping(&prepared(&store, &providers, &value, 100), "e", &note.id);
        let ids = [raw.id.clone()];
        store.insert(raw, None);
        let mut receipts = Receipts::default();
        let mut check = |store: &Store| {
            receipts.sync(store, &providers, &ids, 120).unwrap();
            receipts.advance(store, &providers, 120, 4);
            let total = receipts.total(store, &providers, &target, 120);
            let listed = receipts.get(store, &ids[0]).is_some();
            (listed, total.receipts, total.unverified)
        };
        assert_eq!(check(&store), (true, 0, 1), "shown, not counted");
        store.insert(note, None);
        let settled = if honest { (true, 1, 0) } else { (false, 0, 0) };
        assert_eq!(check(&store), settled, "honest: {honest}");
    }
}
/// The provider to ask is the recipient's, and only the receipt names them while the note is missing.
#[test]
fn a_missing_note_still_asks_the_provider_its_receipt_names() {
    let (mut store, providers, value) = setup();
    let id = "11".repeat(32);
    store.insert(
        zapping(&prepared(&store, &providers, &value, 100), "e", &id),
        None,
    );
    let mut state = State::default();
    let visible = [Target::Event { id }];
    for now in 100..103 {
        state.tick(
            &store,
            &visible,
            &Default::default(),
            &Default::default(),
            now,
        );
    }
    let asked = state.effects().providers;
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0].binding.recipient, key(2).public_key());
}
