use super::*;

fn word(mut n: u64) -> String {
    let mut key = String::from("word");
    for _ in 0..4 {
        key.push((b'a' + (n % 26) as u8) as char);
        n /= 26;
    }
    key
}
#[test]
fn pressure_caps_visits_pairs_bytes_unicode_rules_capacity_and_deadline() {
    let mut e = engine();
    e.store = Store::new(20_000);
    for n in 1..=16_400 {
        e.store.insert(
            event(n, n, if n % 2 == 0 { 1 } else { 42 }, "", vec![]),
            Some(OTHER),
        );
    }
    let out = sample(&e);
    assert_eq!(out["coverage"]["indexVisits"], 16384);
    // Notes stop at 12288 visits; the reserved act pass takes the other 4096.
    assert_eq!(out["coverage"]["noSourceEvidence"], 6144);
    assert_eq!(out["coverage"]["resourceOmitted"], 2);
    assert_eq!(out["outcome"]["reasons"], json!(["budget"]));

    let mut e = engine();
    for i in 0..1100 {
        let words = (0..16)
            .map(|j| {
                word(if i < 76 {
                    5000 + i * 16 + j
                } else {
                    (i % 256) * 16 + j
                })
            })
            .collect::<Vec<_>>();
        put(&mut e, note(1 + i, 1 + i, &words.join(" ")));
    }
    let out = sample(&e);
    assert_eq!(out["coverage"]["termPairs"], 16384, "{out}");
    assert_eq!(out["coverage"]["resourceOmitted"], 76 * 16);
    assert_eq!(out["outcome"]["reasons"], json!(["budget"]));
    assert_eq!(out["result"]["terms"][0]["uniqueAuthors"], 4);
    let mut e = engine();
    e.store = Store::new(7000);
    for i in 1..=2049 {
        put(&mut e, note(i, i, ""));
    }
    for i in 1..=4097 {
        put(&mut e, act(5000 + i, 7000 + i, 7, 2049));
    }
    let out = sample(&e);
    assert_eq!(out["coverage"]["admittedNotes"], 2048);
    assert_eq!(out["coverage"]["targetPairs"], 4096);
    assert_eq!(out["coverage"]["resourceOmitted"], 2);
    assert_eq!(out["result"]["notes"][0]["reactionAuthors"], 4096);

    let mut e = engine();
    put(&mut e, note(1, 1, &"ﷺ".repeat(1000)));
    put(&mut e, note(2, 1, &"天".repeat(1000)));
    put(&mut e, event(3, 1, 1, "tagged", vec![tag("t", "x"); 65]));
    put(
        &mut e,
        event(4, 1, 1, "tagged", vec![vec!["x".to_owned(); 129]]),
    );
    put(&mut e, note(5, 1, &"a".repeat(4097)));
    let out = sample(&e);
    assert_eq!(out["coverage"]["oversized"], 3);
    assert_eq!(out["coverage"]["resourceOmitted"], 2);
    assert_eq!(out["coverage"]["admittedNotes"], 0);

    let account = id(900);
    let mut s = Service::default();
    launch(&mut s, &e, &account, Cohort::All);
    let out = s.pump(&e, Some(&account), || MS + 2000);
    assert_eq!(out.len(), 1);
    assert_eq!(
        wire(&out[0])["update"]["outcome"]["reasons"],
        json!(["deadline"])
    );
    let (reserved, scratch) = votes::Votes::reserve(50_000).expect("capacity accounting");
    assert!(reserved.reservations(50_000) <= scratch && scratch <= 8 * 1024 * 1024);
    let mut e = engine();
    let follows = (1..=50_000).map(|i| tag("p", &id(i + 1000))).collect();
    put(&mut e, event(8, 900, 3, "", follows));
    let words = (0..512).map(|i| tag("word", &word(i))).collect();
    put(&mut e, event(9, 900, 10000, "", words));
    put(&mut e, note(10, 1100, &"x".repeat(4096)));
    let out = run(&e, &account, Cohort::Follows);
    assert_eq!(out["coverage"]["cohortSize"], 50000);
    assert_eq!(out["coverage"]["admittedNotes"], 1);
    assert_eq!(out["outcome"]["kind"], "completeBounded");
    put(
        &mut e,
        event(11, 903, 10000, "", vec![tag("word", "overflow"); 513]),
    );
    let account = id(903);
    launch(&mut s, &e, &account, Cohort::All);
    let out = pump(&mut s, &e, &account);
    assert_eq!(
        wire(&out[0])["update"]["outcome"]["code"],
        "policyUnavailable"
    );
}
