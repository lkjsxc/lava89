use super::*;
use crate::engine::accounts::Accounts;

fn start() -> LibraryNetwork {
    let mut lib = LibraryNetwork::default();
    lib.configure(vec![RELAY.into()], NOW).expect("configure");
    lib.connected(RELAY, NOW + 1);
    lib
}

#[test]
fn split_envelopes_need_all_answers_and_ignore_stale_wire_ids() {
    let mut lib = start();
    lib.net.relays.get_mut(RELAY).expect("relay").max_filters = 1;
    lib.query(
        "q".into(),
        vec![json!({"kinds":[1]}), json!({"kinds":[2]})],
        NOW + 2,
    )
    .expect("query");
    let reqs: Vec<_> = frames(&mut lib)
        .into_iter()
        .filter(|f| f[0] == "REQ")
        .collect();
    assert_eq!(reqs.len(), 2);
    lib.message(RELAY, r#"["CLOSED","stale","blocked: stale"]"#, NOW + 3);
    lib.message(RELAY, &json!(["EOSE", reqs[0][1]]).to_string(), NOW + 4);
    assert!(lib.output().is_empty());
    lib.message(
        RELAY,
        &json!(["CLOSED", reqs[1][1], "blocked: second"]).to_string(),
        NOW + 5,
    );
    assert!(
        lib.output()
            .iter()
            .any(|m| m["result"]["status"] == "closed")
    );
    assert!(lib.net.requests.is_empty());
}

#[test]
fn library_auth_requires_demand_and_ignores_stale_signatures() {
    let mut lib = start();
    let mut accounts = Accounts::default();
    accounts.add("create", None).expect("account");
    lib.enable_auth(accounts.active.as_deref().expect("owner"), NOW + 2)
        .expect("enable");
    lib.query("q".into(), vec![json!({"kinds":[1]})], NOW + 3)
        .expect("query");
    let wire = frames(&mut lib)
        .into_iter()
        .find(|f| f[0] == "REQ")
        .expect("request");
    lib.message(RELAY, r#"["AUTH","challenge-a"]"#, NOW + 4);
    assert!(lib.output().is_empty());
    lib.message(
        RELAY,
        &json!(["CLOSED", wire[1], "auth-required: test"]).to_string(),
        NOW + 5,
    );
    let first = lib.output().pop().expect("signing job");
    let token = first["token"]
        .as_str()
        .expect("token")
        .parse()
        .expect("number");
    let unsigned = serde_json::from_value(first["event"].clone()).expect("event");
    let signed = json!(accounts.sign(&unsigned).expect("sign").expect("signature"));
    lib.message(RELAY, r#"["AUTH","challenge-b"]"#, NOW + 6);
    let second = lib.output().pop().expect("replacement job");
    assert_eq!(second["event"]["tags"][1][1], "challenge-b");
    lib.auth_reply(RELAY, token, &signed, NOW + 7);
    let replacement = second["token"]
        .as_str()
        .expect("token")
        .parse()
        .expect("number");
    lib.auth_reply(RELAY, replacement, &signed, NOW + 8);
    assert!(!frames(&mut lib).iter().any(|v| v[0] == "AUTH"));
    assert!(
        lib.output()
            .iter()
            .any(|m| m["result"]["reason"] == "authentication-failed")
    );
    assert_eq!(lib.snapshot(), "[]");
}

#[test]
fn direct_deletions_and_counts_do_not_wait_for_an_app_view() {
    for filter in [
        json!({"kinds":[5]}),
        json!({"kinds":[6,7,16],"#e":["ab".repeat(32)]}),
    ] {
        let mut lib = start();
        lib.query("q".into(), vec![filter.clone()], NOW + 2)
            .expect("query");
        assert!(frames(&mut lib).iter().any(|f| f[0] == "REQ"), "{filter}");
    }
}

#[test]
fn answered_envelope_cannot_request_auth_while_a_sibling_is_pending() {
    let mut lib = start();
    lib.net.relays.get_mut(RELAY).expect("relay").max_filters = 1;
    lib.enable_auth(&"ab".repeat(32), NOW + 1).expect("auth");
    lib.query(
        "q".into(),
        vec![json!({"kinds":[1]}), json!({"kinds":[2]})],
        NOW + 2,
    )
    .expect("query");
    let reqs: Vec<_> = frames(&mut lib)
        .into_iter()
        .filter(|f| f[0] == "REQ")
        .collect();
    assert_eq!(reqs.len(), 2);
    lib.message(RELAY, r#"["AUTH","challenge"]"#, NOW + 3);
    lib.message(RELAY, &json!(["EOSE", reqs[0][1]]).to_string(), NOW + 4);
    lib.message(
        RELAY,
        &json!(["CLOSED", reqs[0][1], "auth-required: read"]).to_string(),
        NOW + 5,
    );
    assert!(lib.output().is_empty(), "no signer demand after EOSE");
    assert_eq!(frames(&mut lib), [json!(["CLOSE", reqs[0][1]])]);
    lib.message(RELAY, &json!(["EOSE", reqs[1][1]]).to_string(), NOW + 2000);
    assert_eq!(lib.output()[0]["result"]["status"], "eose");
}

#[test]
fn reconfigure_only_interrupts_unanswered_relays_and_bounds_reasons() {
    let mut lib = start();
    let second = "wss://second.test/";
    lib.configure(vec![RELAY.into(), second.into()], NOW + 2)
        .expect("configure");
    lib.connected(second, NOW + 3);
    lib.query("q".into(), vec![json!({"kinds":[1]})], NOW + 4)
        .expect("query");
    let wire = lib
        .net
        .requests
        .values()
        .find(|r| r.relay == RELAY)
        .expect("request")
        .wire_id
        .clone();
    lib.message(
        RELAY,
        &json!(["CLOSED", wire, "界".repeat(600)]).to_string(),
        NOW + 5,
    );
    lib.configure(vec![RELAY.into()], NOW + 6).expect("replace");
    let results: Vec<_> = lib
        .output()
        .into_iter()
        .map(|m| m["result"].clone())
        .collect();
    assert_eq!(
        results,
        [
            json!({"url":RELAY,"status":"closed","reason":"界".repeat(512)}),
            json!({"url":second,"status":"disconnected"}),
        ]
    );
    assert!(lib.net.requests.is_empty());
}
