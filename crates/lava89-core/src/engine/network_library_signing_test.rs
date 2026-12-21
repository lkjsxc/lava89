use super::*;

fn blocked(relays: &[&str], auth: bool) -> (LibraryNetwork, Accounts) {
    let mut lib = LibraryNetwork::default();
    let mut accounts = Accounts::default();
    if auth {
        accounts.add("create", None).expect("account");
        lib.enable_auth(accounts.active.as_deref().expect("owner"), NOW)
            .expect("enable");
    }
    lib.configure(relays.iter().map(|r| r.to_string()).collect(), NOW)
        .expect("relays");
    for relay in relays {
        lib.connected(relay, NOW + 1);
    }
    lib.query("q".into(), vec![json!({"kinds":[1]})], NOW + 2)
        .expect("query");
    for &relay in relays {
        let wire = lib
            .net
            .requests
            .values()
            .find(|q| q.relay == relay && q.sent)
            .expect("sent request")
            .wire_id
            .clone();
        lib.message(relay, r#"["AUTH","challenge"]"#, NOW + 3);
        lib.message(
            relay,
            &json!(["CLOSED", wire, "auth-required: read"]).to_string(),
            NOW + 3,
        );
    }
    (lib, accounts)
}

fn sign(lib: &mut LibraryNetwork, accounts: &Accounts, job: &Value, now: u64) -> Value {
    let relay = job["relay"].as_str().expect("relay");
    let token = job["token"]
        .as_str()
        .expect("token")
        .parse()
        .expect("number");
    let event = serde_json::from_value(job["event"].clone()).expect("event");
    let signed = json!(accounts.sign(&event).expect("sign").expect("signature"));
    lib.auth_reply(relay, token, Some(&signed), now);
    signed
}

#[test]
fn auth_required_without_opt_in_keeps_relay_text() {
    let (mut lib, _) = blocked(&[RELAY], false);
    assert_eq!(
        lib.output()[0]["result"],
        json!({
            "url":RELAY,"status":"closed","cause":"auth-required","reason":"auth-required: read"
        })
    );
}

#[test]
fn signing_wait_is_non_terminal_until_auth_timeout() {
    let (mut lib, _) = blocked(&[RELAY], true);
    let out = lib.output();
    assert_eq!(out[0], json!({"t":"relay-wait","sub":"q","relay":RELAY}));
    assert_eq!(out[1]["t"], "auth");
    lib.tick(NOW + 60_002);
    assert!(lib.output().is_empty());
    lib.tick(NOW + 60_003);
    let done = lib.output();
    assert_eq!(
        done[0]["result"],
        json!({"url":RELAY,"status":"closed","cause":"auth-timeout"})
    );
    assert_eq!(
        done.last(),
        Some(&json!({"t":"auth-cancel","relay":RELAY,"token":out[1]["token"]}))
    );
}

#[test]
fn rejected_auth_cannot_spoof_local_timeout() {
    let (mut lib, accounts) = blocked(&[RELAY], true);
    let job = lib.output().pop().expect("job");
    let signed = sign(&mut lib, &accounts, &job, NOW + 4);
    assert_eq!(
        lib.output(),
        [json!({"t":"relay-resume","sub":"q","relay":RELAY})]
    );
    lib.message(
        RELAY,
        &json!(["OK", signed["id"], false, "authentication-timeout"]).to_string(),
        NOW + 5,
    );
    assert_eq!(
        lib.output()[0]["result"],
        json!({
            "url":RELAY,"status":"closed","cause":"auth-rejected","reason":"authentication-timeout"
        })
    );
}

#[test]
fn three_relays_share_one_signing_call_without_waiting_for_acks() {
    let relays = [RELAY, "wss://second.test/", "wss://third.test/"];
    let (mut lib, accounts) = blocked(&relays, true);
    let mut calls = BTreeSet::new();
    for i in 0..3 {
        let out = lib.output();
        if i == 0 {
            assert_eq!(out.iter().filter(|m| m["t"] == "relay-wait").count(), 3);
        }
        let jobs: Vec<_> = out.iter().filter(|m| m["t"] == "auth").collect();
        assert_eq!(jobs.len(), 1);
        assert!(calls.insert(jobs[0]["relay"].as_str().expect("relay").to_owned()));
        lib.tick(NOW + 4 + i);
        assert!(lib.output().is_empty());
        sign(&mut lib, &accounts, jobs[0], NOW + 4 + i);
    }
    assert_eq!(calls.len(), 3);
    assert_eq!(
        frames(&mut lib).iter().filter(|m| m[0] == "AUTH").count(),
        3
    );
    assert!(lib.output().iter().all(|m| m["t"] == "relay-resume"));
}

#[test]
fn reconfiguration_cannot_release_a_live_signer_or_reuse_its_reply() {
    let (mut lib, accounts) = blocked(&[RELAY], true);
    let old = lib.output().pop().expect("signing job");
    let other = "wss://replacement.test/";
    lib.configure(vec![other.into()], NOW + 4).expect("replace");
    let done = lib.output();
    assert_eq!(done[0]["result"]["cause"], "reconfigured");
    assert_eq!(
        done[1],
        json!({"t":"auth-cancel","relay":RELAY,"token":old["token"]})
    );
    lib.connected(other, NOW + 5);
    lib.query("next".into(), vec![json!({"kinds":[1]})], NOW + 6)
        .expect("query");
    let wire = lib
        .net
        .requests
        .values()
        .next()
        .expect("new request")
        .wire_id
        .clone();
    lib.message(other, r#"["AUTH","new"]"#, NOW + 7);
    lib.message(
        other,
        &json!(["CLOSED", wire, "auth-required: read"]).to_string(),
        NOW + 8,
    );
    assert_eq!(
        lib.output(),
        [json!({"t":"relay-wait","sub":"next","relay":other})]
    );
    sign(&mut lib, &accounts, &old, NOW + 9);
    assert!(!frames(&mut lib).iter().any(|frame| frame[0] == "AUTH"));
    let new = lib.output().pop().expect("next job");
    assert_eq!(new["relay"], other);
    assert_ne!(old["token"], new["token"]);
    sign(&mut lib, &accounts, &old, NOW + 10);
    assert!(lib.output().is_empty());
    sign(&mut lib, &accounts, &new, NOW + 11);
    assert_eq!(
        frames(&mut lib)
            .iter()
            .filter(|frame| frame[0] == "AUTH")
            .count(),
        1
    );
}

#[path = "network_library_consent_test.rs"]
mod consent;
