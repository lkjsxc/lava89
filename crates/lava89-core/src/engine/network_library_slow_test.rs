//! Slow answers and several watches on one relay, driven by the Worker's timer.
use super::*;

/// The relay's frames for one 100 ms turn, with its open subscriptions.
fn turn(lib: &mut LibraryNetwork, open: &mut BTreeMap<String, u64>, now: u64) {
    for frame in frames(lib) {
        let wire = frame[1].as_str().unwrap_or_default().to_owned();
        if frame[0] == "REQ" {
            open.insert(wire, now);
        } else if frame[0] == "CLOSE" {
            open.remove(&wire);
        }
    }
    lib.timer_tick(now, now - 100);
}

#[test]
fn query_receives_an_answer_that_takes_six_seconds() {
    let mut lib = LibraryNetwork::default();
    lib.configure(vec![RELAY.into()], NOW).expect("relay");
    lib.connected(RELAY, NOW);
    lib.query("q".into(), vec![json!({"kinds":[1]})], NOW)
        .expect("query");
    let mut open = BTreeMap::new();
    let mut output = Vec::new();
    for now in (NOW..NOW + 20_000).step_by(100) {
        turn(&mut lib, &mut open, now);
        // A CLOSE cancels the relay's work. Each REQ takes six seconds.
        for (wire, _) in open.clone().iter().filter(|(_, at)| now == **at + 6_000) {
            lib.message(RELAY, &json!(["EOSE", wire]).to_string(), now);
        }
        output.extend(lib.output());
    }
    assert_eq!(
        output,
        vec![
            json!({"t":"relay","sub":"q","result":{"url":RELAY,"status":"eose"}}),
            json!({"t":"eose","sub":"q"}),
        ]
    );
}

#[test]
fn a_fifth_subscription_keeps_the_first_four_live() {
    let mut lib = LibraryNetwork::default();
    lib.configure(vec![RELAY.into()], NOW).expect("relay");
    lib.connected(RELAY, NOW);
    for tag in ["a", "b", "c", "d", "e"] {
        lib.subscribe(tag.into(), vec![json!({"kinds":[1],"#t":[tag]})], NOW)
            .expect("subscribe");
    }
    let mut open = BTreeMap::new();
    let mut answered = Vec::new();
    for now in (NOW..NOW + 10_000).step_by(100) {
        turn(&mut lib, &mut open, now);
        for (wire, _) in open.clone().iter().filter(|(_, at)| now == **at + 100) {
            lib.message(RELAY, &json!(["EOSE", wire]).to_string(), now);
        }
        if now == NOW + 1_000 {
            answered = lib.output();
        }
    }
    assert_eq!(answered.len(), 5, "every EOSE arrives within a second");
    assert_eq!(open.len(), 5, "every subscription stays open on the relay");
}
