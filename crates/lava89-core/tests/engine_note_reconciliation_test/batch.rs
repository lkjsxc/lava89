use super::*;
#[path = "batch_fixture.rs"]
mod batch_fixture;
#[path = "batch_trace.rs"]
mod batch_trace;
use batch_fixture::{BATCH, BYTES, COUNT, Fillers, SLICE};
use batch_trace::Trace;

fn ingest(e: &mut Engine, trace: &mut Trace, events: Vec<NostrEvent>) {
    for slice in events.chunks(SLICE) {
        for event in slice {
            e.enqueue(RELAY.into(), event.clone());
        }
        assert!(e.verification_ready());
        trace.tick(e);
        for event in slice {
            let row = e.store.lease(&event.id).expect("verified background row");
            trace.expect(&event.id, row.managed_bytes());
        }
        trace.check(e);
    }
}

#[test]
fn accepted_note_claims_the_first_fitting_batch_before_competing_ingress() {
    let mut e = batch_fixture::engine();
    let mut trace = Trace::default();
    let mut fillers = Fillers::new();
    let note = batch_fixture::note(BATCH * fillers.small + 16 * 1024);

    // One small batch cannot pay for the note. The mixed batch can, but
    // another full slice of large arrivals would take that opening away.
    ingest(&mut e, &mut trace, fillers.slice(false, BATCH));
    ingest(&mut e, &mut trace, fillers.slice(true, SLICE));
    ingest(&mut e, &mut trace, fillers.slice(false, BATCH - SLICE));
    // Shared tag atoms keep the resident Store below its own byte limit.
    for large in [true, false] {
        let charge = if large { fillers.large } else { fillers.small };
        loop {
            let event = fillers.next(large);
            if !e.pending.can_admit(&event) {
                break;
            }
            let room = BYTES - e.pending.payload_bytes();
            // Use full slices while there is ample headroom for conservative admission.
            let mut events = vec![event];
            if room >= 2 * SLICE * charge {
                events.extend(fillers.slice(large, SLICE - 1));
            }
            ingest(&mut e, &mut trace, events);
        }
    }
    let id = &note.event.id;
    assert!(BYTES - e.pending.payload_bytes() < note.charge);
    assert!(e.network.note_outbox.restore(&note.event.pubkey, &note.raw));
    e.reconcile_signed_note(note.status);
    terminal::assert_sent(&e.network.note_outbox);
    assert!(e.store.lease(id).is_some());
    trace.check(&e);

    assert_eq!(trace.commit(&mut e), BATCH);
    assert!(BYTES - e.pending.payload_bytes() < note.charge);
    ingest(&mut e, &mut trace, fillers.slice(false, BATCH));

    assert_eq!(trace.commit(&mut e), BATCH);
    let room = BYTES - e.pending.payload_bytes();
    assert!(e.pending.len() < COUNT && room >= note.charge);
    assert!(room < note.charge + SLICE * fillers.large);
    let arrivals = fillers.slice(true, SLICE);
    for event in &arrivals {
        e.enqueue(RELAY.into(), event.clone());
    }
    assert!(e.verification_ready());
    trace.tick(&mut e);
    trace.expect(id, note.charge);
    let admitted = arrivals
        .iter()
        .take_while(|event| e.store.lease(&event.id).is_some())
        .count();
    assert!(
        (1..SLICE).contains(&admitted),
        "the note and some background writes must fit"
    );
    for event in &arrivals[..admitted] {
        trace.expect(&event.id, fillers.large);
    }
    trace.check(&e);

    // The remaining arrivals continue on the next opening. Check every
    // actual batch through the note and the competing writes, including IDs.
    assert_eq!(trace.commit(&mut e), BATCH);
    trace.tick(&mut e);
    for event in &arrivals[admitted..] {
        assert!(e.store.lease(&event.id).is_some());
        trace.expect(&event.id, fillers.large);
    }
    trace.check(&e);
    while !e.pending.is_empty() {
        trace.commit(&mut e);
        trace.tick(&mut e);
        trace.check(&e);
    }
    assert!(trace.acknowledged(id));
    terminal::assert_sent(&e.network.note_outbox);
}
