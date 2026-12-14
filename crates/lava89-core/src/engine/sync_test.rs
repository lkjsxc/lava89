use super::*;
#[test]
fn self_encrypted_content_rejects_other_key() -> lava89_nips::Result<()> {
    use lava89_nips::{keys::SecretKey, nip44};
    let owner = SecretKey::from_bytes([1; 32])?;
    let other = SecretKey::from_bytes([2; 32])?;
    let own = nip44::conversation_key(&owner, &owner.public_bytes())?;
    let wrong = nip44::conversation_key(&other, &owner.public_bytes())?;
    let encrypted = nip44::encrypt("private layout", &own, &[3; 32])?;
    assert_eq!(nip44::decrypt(&encrypted, &own)?, "private layout");
    assert!(nip44::decrypt(&encrypted, &wrong).is_err());
    Ok(())
}
#[test]
fn canonical_hash_and_rate_limit() {
    let mut ledger = Ledger::default();
    let a = "account";
    let tag = "lava89:wm:wide";
    let first = hash(&canonical(&serde_json::json!({"b":2,"a":1})));
    assert_eq!(first, hash(&canonical(&serde_json::json!({"a":1,"b":2}))));
    assert_eq!(ledger.admit(a, tag, first, 0), Ok(None));
    let published = Revision {
        at: 1,
        id: "b".into(),
    };
    ledger.observe(a, tag, published.clone(), Some(first));
    assert_eq!(ledger.admit(a, tag, first, 60000), Ok(Some(published)));
    assert_eq!(ledger.admit(a, tag, [9; 32], 59999), Err("rate-limited"));
    assert!(ledger.admit(a, tag, [9; 32], 60000).is_ok());
    assert!(ledger.admit(a, "lava89:wm:phone", [9; 32], 1).is_ok());
    assert!(ledger.first_oversized(a, tag));
    assert!(!ledger.first_oversized(a, tag));
    assert!(valid_tag(tag));
    assert!(!valid_tag("lava89:wm:wide:extra"));
}

#[test]
fn deduplication_uses_only_the_latest_revision() {
    let mut ledger = Ledger::default();
    let account = "account";
    let tag = "lava89:wm:wide";
    let known = Revision {
        at: 10,
        id: "b".into(),
    };
    let late = Revision {
        at: 9,
        id: "a".into(),
    };
    let tie_loser = Revision {
        at: 10,
        id: "c".into(),
    };
    let tie_winner = Revision {
        at: 10,
        id: "a".into(),
    };
    let digest = hash("layout");
    ledger.observe(account, tag, known.clone(), Some(digest));
    ledger.observe(account, tag, late, Some(hash("old")));
    ledger.observe(account, tag, tie_loser, Some(hash("old")));
    ledger.observe(account, tag, known.clone(), None);
    assert_eq!(
        ledger.admit(account, tag, digest, 0),
        Ok(Some(known.clone()))
    );

    // A restored page may know the winner before this Worker reads its content.
    ledger.observe(account, tag, tie_winner.clone(), None);
    ledger.observe(account, tag, known, Some(digest));
    assert_eq!(ledger.admit(account, tag, digest, 0), Ok(None));
    assert_eq!(ledger.timestamp(account, tag, 8), 11);

    ledger.observe(account, tag, tie_winner.clone(), Some(digest));
    assert_eq!(ledger.admit(account, tag, digest, 0), Ok(Some(tie_winner)));
}

#[test]
fn delayed_layout_rebases_on_a_possibly_sent_floor_without_claiming_success() {
    let mut ledger = Ledger::default();
    let tag = "lava89:wm:wide";
    let old = Revision {
        at: 25,
        id: "a".into(),
    };
    let pending = Revision {
        at: 40,
        id: "b".into(),
    };
    ledger.observe("owner", tag, old.clone(), Some(hash("A")));
    ledger.observe("owner", tag, pending.clone(), None);
    assert!(!ledger.current("owner", tag, &old));
    assert_eq!(ledger.admit("owner", tag, hash("A"), 60_000), Ok(None));
    assert_eq!(
        ledger.ordered_timestamp("owner", tag, Some(24), Some(&old), 27),
        41
    );
    assert_eq!(
        ledger.ordered_timestamp("other", tag, Some(24), None, 27),
        24
    );
    assert_eq!(
        ledger.ordered_timestamp("owner", tag, Some(24), Some(&old), 27),
        41
    );
}

#[test]
fn read_winner_is_independent_of_route_order_and_partial_responses()
-> Result<(), Box<dyn std::error::Error>> {
    let mut a = crate::engine::accounts::Accounts::default();
    a.add("create", None)?;
    let account = a.active.clone().ok_or("account")?;
    let tag = "lava89:wm:wide";
    let route = |at| -> Result<_, Box<dyn std::error::Error>> {
        let signed = a
            .sign(&unsigned(&account, tag, at, format!("enc{at}")))?
            .ok_or("signature")?;
        let mut rows = BTreeMap::new();
        newest(&mut rows, signed, &account, &[tag.into()]);
        Ok(rows)
    };
    let old = route(140)?;
    let latest = route(141)?;
    for answers in [
        [(true, old.clone()), (true, latest.clone())],
        [(true, latest.clone()), (true, old.clone())],
        [(false, old.clone()), (true, latest.clone())],
    ] {
        let merged = completed_records(answers)?;
        assert_eq!(merged[tag].id, latest[tag].id);
    }
    let mut ledger = Ledger::default();
    let floor = Revision::from(&latest[tag]);
    assert!(
        ledger
            .read_records(&account, [(true, old.clone()), (false, latest.clone())])
            .is_err()
    );
    assert!(ledger.current(&account, tag, &floor));
    assert!(!ledger.current(&account, tag, &Revision::from(&old[tag])));
    assert!(ledger.ordered_timestamp(&account, tag, Some(100), None, 142) > floor.at);
    assert!(ledger.read_records(&account, [(false, latest)]).is_err());
    Ok(())
}
