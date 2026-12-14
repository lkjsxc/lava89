use super::*;
use crate::engine::{
    action_window::{Request, edit::Edit},
    private_lists::Access,
};

fn rules(base: u64) -> Vec<Vec<String>> {
    vec![
        tag("p", &id(base)),
        tag("e", &id(base + 1)),
        tag("word", &format!("bad{base}")),
        tag("t", &format!("tag{base}")),
    ]
}
fn muted_inputs(e: &mut Engine, base: u64) {
    put(e, note(base, base, "leaking"));
    put(e, note(base + 1, 2, "leaking"));
    put(
        e,
        event(
            base + 2,
            2,
            1,
            "leaking",
            vec![vec!["e".into(), id(base + 1), "".into(), "root".into()]],
        ),
    );
    put(e, note(base + 3, 2, &format!("leaking BAD{base}")));
    put(
        e,
        event(
            base + 4,
            2,
            1,
            "leaking",
            vec![tag("t", &format!("TAG{base}"))],
        ),
    );
    put(e, act(base + 5, base, 7, 1));
    put(e, act(base + 6, 4, 7, base));
}
#[test]
fn redaction_private_authority_grace_edits_deletion_and_final_expiry() {
    let mut e = engine();
    put(&mut e, note(1, 1, "visible"));
    put(&mut e, note(2, 2, "visible"));
    put(&mut e, act(3, 3, 7, 1));
    muted_inputs(&mut e, 100);
    muted_inputs(&mut e, 200);
    let list = signed(
        77,
        10000,
        "AAAAAAAAAAAAAAAAAAAAAA==?iv=AAAAAAAAAAAAAAAAAAAAAA==",
        rules(100),
    );
    let account = list.pubkey.clone();
    put(&mut e, list);
    let mut s = Service::default();
    let request = || start("q", Cohort::All);
    let fail = s.start(&e, Some(&account), 1, request(), MS);
    assert_eq!(
        wire(&fail[0])["update"]["outcome"]["code"],
        "policyUnavailable"
    );
    let access = Access {
        authority: 1,
        local: true,
        error: None,
    };
    e.private_reads
        .sync(&e.store, [(account.clone(), access)].into(), vec![], MS);
    let job = e
        .private_reads
        .next_local_mute(&e.store, MS)
        .expect("encrypted policy");
    let entries = serde_json::to_string(&rules(200)).expect("tags");
    let tags = e
        .private_reads
        .finish(&e.store, &job, Ok(entries), MS, false)
        .expect("resolved");
    e.private_lists.insert(job.event, tags);
    launch(&mut s, &e, &account, Cohort::All);
    let out = finish(&mut s, &e, &account);
    assert_eq!(out["coverage"]["admittedNotes"], 2, "{out}");
    assert_eq!(out["coverage"]["termPairs"], 2);
    assert_eq!(out["coverage"]["targetPairs"], 1);
    assert_eq!(out["result"]["notes"][0]["id"], id(1));
    assert!(!out.to_string().contains("leaking"));
    let action=serde_json::from_value(json!({"a":"mute","as":account,"on":true,"visibility":"private","target":{"k":"word","word":"visible"}})).expect("action");
    e.preview_action_window(
        Request {
            client: 1,
            req: "mute".into(),
        },
        Edit::read(&action).expect("preview"),
    );
    assert_eq!(
        wire(&s.validate(&e, Some(&account), MS)[0])["t"],
        "trending.invalidated"
    );
    assert_eq!(
        run(&e, &account, Cohort::All)["coverage"]["admittedNotes"],
        0
    );

    let mut e = engine();
    absent(&mut e, &account);
    let target = signed(81, 1, "target", vec![]);
    let delete = |key| signed(key, 5, "", vec![tag("e", &target.id)]);
    put(&mut e, target.clone());
    put(&mut e, event(2, 3, 7, "+", vec![tag("e", &target.id)]));
    let mut s = Service::default();
    launch(&mut s, &e, &account, Cohort::All);
    finish(&mut s, &e, &account);
    put(&mut e, delete(82));
    assert!(s.validate(&e, Some(&account), MS).is_empty());
    let mut proof = proof::Proof::capture(&e, &account, Cohort::All).expect("proof");
    let mut scan = scan::Scan::new(&e, request().query, &proof, NOW).expect("scan");
    while scan.phase != scan::Phase::Rank {
        assert!(
            scan.step(&e, &mut proof, &mut budget::Work::default())
                .expect("unit")
        );
    }
    put(&mut e, delete(81));
    assert!(!proof.current(&e, Some(&account), MS));
    assert_eq!(
        wire(&s.validate(&e, Some(&account), MS)[0])["t"],
        "trending.invalidated"
    );
    assert_eq!(sample(&e)["result"]["notes"], json!([]));

    let mut e = engine();
    absent(&mut e, &account);
    put(
        &mut e,
        event(
            1,
            1,
            1,
            "expires",
            vec![tag("expiration", &(NOW + 1).to_string())],
        ),
    );
    launch(&mut s, &e, &account, Cohort::All);
    assert!(s.pump(&e, Some(&account), || MS).is_empty());
    let mut count = 0;
    let out = s.pump(&e, Some(&account), || {
        count += 1;
        if count <= 2 { MS } else { MS + 1000 }
    });
    assert_eq!(out.len(), 1);
    assert_eq!(
        wire(&out[0])["update"]["outcome"]["reasons"],
        json!(["invalidated"])
    );
}
