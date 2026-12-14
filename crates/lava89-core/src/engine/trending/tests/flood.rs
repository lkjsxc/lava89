use super::*;

#[test]
fn one_author_or_actor_cannot_exhaust_note_or_act_admission() {
    // One author's 3000 newest notes; ten older independent authors agree.
    let mut e = engine();
    e.store = Store::new(10_000);
    absent(&mut e, &id(900));
    for i in 0..3000 {
        put(&mut e, note(5000 + i, 50, &format!("flood{i}")));
    }
    for i in 1..=10 {
        put(&mut e, note(i, 100 + i, "agree"));
    }
    let out = sample(&e);
    let c = &out["coverage"];
    assert_eq!(c["admittedNotes"], 32 + 10, "{out}");
    assert_eq!(c["authorCapped"], 3000 - 32);
    assert_eq!(c["resourceOmitted"], 0);
    assert_eq!(out["outcome"]["kind"], "completeBounded");
    assert_eq!(out["result"]["terms"][0]["key"], "agree");
    assert_eq!(out["result"]["terms"][0]["uniqueAuthors"], 10);

    // One actor's 5000 newest reactions to one note; ten older actors.
    let mut e = engine();
    e.store = Store::new(10_000);
    absent(&mut e, &id(900));
    put(&mut e, note(1, 1, "target"));
    for i in 0..5000 {
        put(&mut e, act(10_000 + i, 60, 7, 1));
    }
    for i in 1..=10 {
        put(&mut e, act(100 + i, 200 + i, 7, 1));
    }
    let out = sample(&e);
    assert_eq!(out["coverage"]["resourceOmitted"], 0, "{out}");
    assert_eq!(out["coverage"]["targetPairs"], 11);
    assert_eq!(out["result"]["notes"][0]["reactionAuthors"], 11);
    assert_eq!(out["outcome"]["kind"], "completeBounded");

    // One actor across many targets stops at 32 and says so.
    let mut e = engine();
    for i in 1..=40 {
        put(&mut e, note(i, i, ""));
        put(&mut e, act(1000 + i, 60, 7, i));
    }
    let out = sample(&e);
    assert_eq!(out["coverage"]["targetPairs"], 32);
    assert_eq!(out["coverage"]["authorCapped"], 8);
}
#[test]
fn a_dense_note_pass_leaves_the_act_pass_its_reserved_visits() {
    let mut e = engine();
    e.store = Store::new(20_000);
    absent(&mut e, &id(900));
    for n in 1..=16_400 {
        e.store.insert(event(n, n, 1, "", vec![]), Some(OTHER));
    }
    put(&mut e, note(20_001, 7, "target"));
    put(&mut e, act(20_002, 8, 7, 20_001));
    let out = sample(&e);
    assert_eq!(out["coverage"]["indexVisits"], 16384, "{out}");
    assert_eq!(out["coverage"]["admittedReactions"], 1);
    assert_eq!(out["result"]["notes"][0]["reactionAuthors"], 1);
    assert_eq!(out["outcome"]["reasons"], json!(["budget"]));
    // Both passes walk every kind: 8192 entries spend the whole bound and
    // leave nothing unvisited, which is complete, not truncated.
    let mut e = engine();
    e.store = Store::new(20_000);
    absent(&mut e, &id(900));
    for n in 1..=8192 {
        e.store.insert(event(n, n, 42, "", vec![]), Some(OTHER));
    }
    let out = sample(&e);
    assert_eq!(out["outcome"]["kind"], "completeBounded", "{out}");
}
#[test]
fn a_muted_note_changes_no_per_person_count() {
    let mut e = engine();
    let list = signed(905, 10000, "", vec![tag("word", "secret")]);
    let account = list.pubkey.clone();
    put(&mut e, list);
    for i in 0..32 {
        put(&mut e, note(100 + i, 5, "plain"));
    }
    put(&mut e, note(1, 5, "secret"));
    let out = run(&e, &account, Cohort::All);
    let c = &out["coverage"];
    assert_eq!(c["scopedNotes"], 32, "{out}");
    assert_eq!(c["admittedNotes"], 32);
    assert_eq!(c["authorCapped"], 0);
}
#[test]
fn refused_actors_take_no_per_person_entry() {
    let (mut votes, scratch) = votes::Votes::reserve(0).expect("capacity");
    let mut c = Coverage::default();
    let mut work = budget::Work::default();
    for n in 1..=budget::NOTES as u64 {
        votes.note(&note(n, n, ""), Default::default(), &mut c, &mut work);
    }
    let attempts = budget::NOTES + budget::ACTS + 1000;
    for i in 0..attempts as u64 {
        votes.act(&act(100_000 + i, 50_000 + i, 7, 1), &mut c);
    }
    assert_eq!(c.target_pairs as usize, budget::ACTS);
    assert_eq!(c.resource_omitted as usize, attempts - budget::ACTS);
    assert_eq!(votes.authors(), budget::NOTES + budget::ACTS);
    assert!(votes.reservations(0) <= scratch);
}
