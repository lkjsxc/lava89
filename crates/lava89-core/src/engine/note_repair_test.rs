use super::*;

#[test]
fn pending_body_recovers_after_boot_pressure_without_delivery_ownership() -> TestResult {
    let (mut engine, event) = fixture(vec![])?;
    sign(&mut engine, &event, KEY);
    let checkpoint = engine.network.note_outbox.snapshot().ok_or("snapshot")?;
    let (mut restarted, _) = fixture(vec![])?;
    restarted.store = Store::with_caps(0, 1).weight_retention();
    assert!(
        restarted
            .network
            .note_outbox
            .restore(&event.pubkey, &checkpoint.rows[0].1)
    );
    assert_eq!(restarted.restore_note_bodies(), 1);
    assert!(restarted.network.note_outbox.pending(&event.id));
    assert!(restarted.store.lease(&event.id).is_none());
    restarted.store = Store::with_caps(4, 4).weight_retention();
    assert_eq!(restarted.restore_note_bodies(), 0);
    assert!(
        restarted
            .store
            .lease(&event.id)
            .is_some_and(|l| l.matches(&event))
    );
    assert!(!restarted.network.publications.contains_key(&event.id));
    Ok(())
}

#[test]
fn discard_and_positive_receipt_preserve_suppression_in_either_order() -> TestResult {
    use network::note_outbox::merge;
    let (mut first, event) = fixture(vec![])?;
    let (mut second, _) = fixture(vec![])?;
    for engine in [&mut first, &mut second] {
        sign(engine, &event, KEY);
    }
    first.network.note_outbox.discard_id(&event.id, 20);
    second
        .network
        .note_outbox
        .accepted(&event.id, &[accepted()], 21);
    let discard = first.network.note_outbox.snapshot().ok_or("discard")?;
    let receipt = second.network.note_outbox.snapshot().ok_or("accept")?;
    let d = &discard.rows[0].1;
    let r = &receipt.rows[0].1;
    for (old, new) in [(d, r), (r, d)] {
        let merged = merge(Some(old), new).ok_or("merge")?;
        let repeated = merge(Some(&merged.raw), r).ok_or("repeat")?;
        let (mut restarted, _) = fixture(vec![])?;
        assert!(
            restarted
                .network
                .note_outbox
                .restore(&event.pubkey, &repeated.raw)
        );
        assert!(restarted.network.note_outbox.statuses(&[KEY.into()])[0].accepted());
        assert!(restarted.missing_recent_notes().is_empty());
        assert!(!restarted.network.note_outbox.pending(&event.id));
    }
    Ok(())
}
