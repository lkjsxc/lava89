use super::*;

fn code(out: &service::Replies) -> Value {
    let msg = wire(&out[0]);
    assert_eq!(msg["update"]["kind"], "finished", "{msg}");
    msg["update"]["outcome"]["code"].clone()
}
#[test]
fn an_unknown_mute_list_withholds_ranks_until_absence_or_policy_is_known() {
    // Cold start or a switched-to saved account: no list held and no finished lookup.
    let mut e = engine();
    put(&mut e, note(1, 1, "muted words here"));
    put(&mut e, note(2, 2, "other words here"));
    let fresh = id(901);
    let out = Service::default().start(&e, Some(&fresh), 1, start("q", Cohort::All), MS);
    assert_eq!(code(&out), "policyUnavailable");
    // Evidence is per account: id(900)'s lookup proves nothing for id(901).
    assert_eq!(sample(&e)["coverage"]["admittedNotes"], 2);
    // An unanswered or truncated lookup is not absence.
    absent(&mut e, &fresh);
    let key = format!("lists:{fresh}");
    e.network.requests.get_mut(&key).expect("lookup").eose = false;
    let out = Service::default().start(&e, Some(&fresh), 1, start("q", Cohort::All), MS);
    assert_eq!(code(&out), "policyUnavailable");
    e.network.requests.get_mut(&key).expect("lookup").eose = true;
    e.network.requests.get_mut(&key).expect("lookup").page_limit = 0;
    let out = Service::default().start(&e, Some(&fresh), 1, start("q", Cohort::All), MS);
    assert_eq!(code(&out), "policyUnavailable");
    // A finished, untruncated lookup: known empty.
    absent(&mut e, &fresh);
    let known = run(&e, &fresh, Cohort::All);
    assert_eq!(known["outcome"]["kind"], "completeBounded");
    assert_eq!(known["coverage"]["admittedNotes"], 2);
    assert!(known["result"]["terms"].to_string().contains("words"));

    // Evidence lost before publication: nothing is published.
    let mut s = Service::default();
    launch(&mut s, &e, &fresh, Cohort::All);
    e.network.requests.remove(&key);
    let out = pump(&mut s, &e, &fresh);
    assert_eq!(out.len(), 1);
    assert_eq!(code(&out), "policyUnavailable");

    // A delayed list revokes a published result; the next count obeys it.
    absent(&mut e, &fresh);
    let mut s = Service::default();
    launch(&mut s, &e, &fresh, Cohort::All);
    finish(&mut s, &e, &fresh);
    let list = signed(901, 10000, "", vec![tag("p", &id(1))]);
    let account = list.pubkey.clone();
    absent(&mut e, &account);
    let mut s = Service::default();
    launch(&mut s, &e, &account, Cohort::All);
    finish(&mut s, &e, &account);
    put(&mut e, list);
    assert_eq!(
        wire(&s.validate(&e, Some(&account), MS)[0])["t"],
        "trending.invalidated"
    );
    e.network.requests.clear();
    let after = run(&e, &account, Cohort::All);
    assert_eq!(after["coverage"]["admittedNotes"], 1, "{after}");
    // Two authors agreed on "words" before; the muted one no longer counts.
    assert_eq!(after["result"]["terms"], json!([]));

    // An encrypted list not yet readable stays unavailable, evidence or not.
    let hidden = signed(902, 10000, "AAAA?iv=AAAA", vec![]);
    let account = hidden.pubkey.clone();
    absent(&mut e, &account);
    put(&mut e, hidden);
    let out = Service::default().start(&e, Some(&account), 1, start("q", Cohort::All), MS);
    assert_eq!(code(&out), "policyUnavailable");
}
