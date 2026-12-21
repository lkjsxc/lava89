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
