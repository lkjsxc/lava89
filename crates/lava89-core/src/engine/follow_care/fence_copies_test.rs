//! A relay may send two signed lists for one read. Write safety must hold
//! every verified copy, not only the one the read displays.
use super::fence::{copy, fenced};
use super::*;
use crate::engine::protocol::Action;

/// Runs one read whose relay A sends `copies` (B never answers unless the
/// read is finished), applies `after`, then reports whether a Follow edit is
/// refused: when built, or, with `signing`, when its signature returns.
fn refused(
    base: &NostrEvent,
    copies: &[&NostrEvent],
    finish: bool,
    signing: bool,
    after: impl Fn(&mut Engine),
) -> bool {
    let mut e = engine(&[A, B]);
    e.store.insert(base.clone(), None);
    let unsigned = signing.then(|| {
        let action = Action::Follow {
            pubkey: key(0xaa),
            value: true,
        };
        e.prepare_action("f".into(), account(), action, NOW);
        e.signing.get("f").expect("no read yet").event.clone()
    });
    start(&mut e);
    let wires = requests(&mut e);
    for c in copies {
        row(&mut e, A, &wires[A], c);
    }
    e.tick(NOW + 1);
    if finish {
        eose(&mut e, A, &wires[A]);
        eose(&mut e, B, &wires[B]);
        e.tick(NOW + 1);
        poll(&mut e, NOW + 1);
        assert!(e.network.care.is_none(), "released to the retained scope");
    } else {
        assert!(e.network.care.is_some(), "B has not answered");
    }
    after(&mut e);
    let Some(unsigned) = unsigned else {
        return fenced(&mut e);
    };
    let template = EventTemplate {
        pubkey: Some(unsigned.pubkey.clone()),
        kind: unsigned.kind,
        content: unsigned.content.clone(),
        created_at: unsigned.created_at,
        tags: unsigned.tags.clone(),
    };
    let secret = parse_secret_key_hex(&"01".repeat(32)).expect("fixture");
    let signed = finalize_event(&template, &secret).expect("signed");
    e.drain();
    e.accept_signature("f".into(), Some(signed.clone()), None, NOW + 2, || ());
    let out = format!(
        "{:?}",
        e.drain()
            .into_iter()
            .map(serde_json::to_value)
            .collect::<Vec<_>>()
    );
    let refused = out.contains("follow-list-newer");
    let kept = e.store.replaceable(&account(), 3).map(|l| l.id.clone());
    let expected = if refused { &base.id } else { &signed.id };
    assert_eq!(
        kept.as_ref(),
        Some(expected),
        "refused lists are never stored"
    );
    refused
}

fn each(test: impl Fn(bool, bool)) {
    for finish in [false, true] {
        for signing in [false, true] {
            test(finish, signing);
        }
    }
}

#[test]
fn a_second_same_second_copy_fences_even_when_the_store_holds_the_winner() {
    let (one, two) = (list(900, 1), copy(900));
    let (low, high) = if one.id < two.id {
        (one, two)
    } else {
        (two, one)
    };
    each(|finish, signing| {
        for order in [[&low, &high], [&high, &low]] {
            let why = format!("{finish} {signing} {}", order[0].id == low.id);
            assert!(refused(&low, &order, finish, signing, |_| ()), "{why}");
        }
        // The Store's own copy alone loses nothing.
        assert!(!refused(&low, &[&low], finish, signing, |_| ()));
    });
}

#[test]
fn a_newer_copy_still_fences_after_the_newest_is_deleted_or_expires() {
    let base = list(900, 1);
    let expires = NOW / 1000 + 10;
    let tags = vec![tag("p", &key(5)), tag("expiration", &expires.to_string())];
    let newest = sign("01", 3, 960, tags, "");
    let newer = copy(950);
    each(|finish, signing| {
        for cause in ["deleted", "expired"] {
            let gone = |e: &mut Engine| {
                if cause == "deleted" {
                    let deletion = sign("01", 5, 970, vec![tag("e", &newest.id)], "");
                    e.store.insert(deletion, None);
                } else {
                    e.store.advance_clock(expires);
                }
            };
            for order in [[&newer, &newest], [&newest, &newer]] {
                let why = format!("{cause} {finish} {signing}");
                assert!(refused(&base, &order, finish, signing, gone), "{why}");
            }
            // With nothing beside it, the gone copy no longer fences.
            assert!(
                !refused(&base, &[&newest], finish, signing, gone),
                "{cause}"
            );
        }
    });
}

fn key(n: usize) -> String {
    format!("{n:064x}")
}
