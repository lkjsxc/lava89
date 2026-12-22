use super::*;

fn token(job: &Value) -> u64 {
    job["token"]
        .as_str()
        .expect("token")
        .parse()
        .expect("number")
}

fn request(lib: &mut LibraryNetwork, relay: &str, now: u64) -> Vec<Value> {
    lib.unsubscribe("q", now);
    lib.configure(vec![], now).expect("drop");
    // The Worker drains disconnects before accepting the next configuration.
    lib.effects();
    lib.configure(vec![relay.into()], now).expect("add");
    let url = lib.relay_urls()[0].clone();
    lib.connected(&url, now + 1);
    lib.query("q".into(), vec![json!({"kinds":[1]})], now + 2)
        .expect("query");
    let id = lib
        .net
        .requests
        .values()
        .find(|r| r.sent)
        .expect("sent")
        .wire_id
        .clone();
    lib.message(&url, r#"["AUTH","again"]"#, now + 3);
    lib.message(
        &url,
        &json!(["CLOSED", id, "auth-required: read"]).to_string(),
        now + 4,
    );
    lib.output()
}

#[test]
fn refusal_survives_transport_eviction_and_capacity_without_mislabeling_new_relays() {
    let (mut lib, _) = blocked(&[RELAY], true);
    let job = lib.output().pop().expect("job");
    lib.auth_reply(RELAY, token(&job), None, NOW + 4);
    let declined = json!({"url":RELAY,"status":"closed","cause":"auth-declined"});
    assert_eq!(lib.output()[0]["result"], declined);
    assert_eq!(lib.snapshot(), "[]");
    let capacity = lib.budgets.decline_bytes / 32;
    for n in 1..capacity {
        let now = NOW + n as u64 * 10;
        let url = format!("wss://r{n}.test/");
        let job = request(&mut lib, &url, now).pop().expect("other relay");
        assert_eq!(job["t"], "auth");
        lib.auth_reply(&url, token(&job), None, now + 5);
        assert_eq!(lib.output()[0]["result"]["cause"], "auth-declined");
    }
    let now = NOW + capacity as u64 * 10;
    let next = request(&mut lib, "wss://other.test/", now);
    assert_eq!(next[0]["result"]["cause"], "auth-required");
    let again = request(&mut lib, "https://LIBRARY.test/#alias", now + 10);
    assert_eq!(again[0]["result"], declined);
    assert!(again.iter().chain(&next).all(|m| m["t"] != "auth"));
    assert_eq!(lib.declined.len(), capacity);
}

#[test]
fn missing_or_invalid_event_is_retryable_on_a_new_socket() {
    let (mut lib, _) = blocked(&[RELAY], true);
    let mut job = lib.output().pop().expect("job");
    for (i, invalid) in [Value::Null, json!({"sig":"invalid"})].iter().enumerate() {
        let now = NOW + 5 + i as u64 * 10;
        lib.auth_reply(RELAY, token(&job), Some(invalid), now);
        assert_eq!(lib.output()[0]["result"]["cause"], "auth-failed");
        job = request(&mut lib, RELAY, now + 1).pop().expect("retry");
        assert_eq!(job["t"], "auth");
    }
    assert!(lib.declined.is_empty());
}

#[test]
fn canceled_null_only_releases_its_slot_once() {
    let (mut lib, accounts) = blocked(&[RELAY], true);
    let first = lib.output().pop().expect("job");
    let id = token(&first);
    lib.message(RELAY, r#"["AUTH","rotated"]"#, NOW + 4);
    assert_eq!(
        lib.output(),
        [json!({"t":"auth-cancel","relay":RELAY,"token":first["token"]})]
    );
    lib.tick(NOW + 5);
    lib.auth_reply(RELAY, id + 1, None, NOW + 6);
    lib.auth_reply("wss://other.test/", id, None, NOW + 6);
    assert!(lib.output().is_empty());
    lib.auth_reply(RELAY, id, None, NOW + 7);
    let current = lib.output().pop().expect("next job");
    assert_eq!(current["event"]["tags"][1][1], "rotated");
    lib.auth_reply(RELAY, id, None, NOW + 8);
    assert!(lib.declined.is_empty());
    sign(&mut lib, &accounts, &current, NOW + 9);
    assert_eq!(
        frames(&mut lib).iter().filter(|f| f[0] == "AUTH").count(),
        1
    );
}

#[test]
fn loss_of_demand_socket_or_deadline_prevents_late_refusal() {
    for reason in ["unsubscribe", "disconnect", "deadline"] {
        let (mut lib, _) = blocked(&[RELAY], true);
        let job = lib.output().pop().expect("job");
        match reason {
            "unsubscribe" => lib.unsubscribe("q", NOW + 4),
            "disconnect" => lib.disconnected(RELAY, NOW + 4),
            _ => {
                // No timer turn between the deadline and the reply.
                lib.auth_reply(RELAY, token(&job), None, NOW + 60_003);
                assert_eq!(lib.output()[0]["result"]["cause"], "auth-timeout");
                assert!(lib.declined.is_empty());
                continue;
            }
        }
        assert!(
            lib.output()
                .contains(&json!({"t":"auth-cancel","relay":RELAY,"token":job["token"]}))
        );
        lib.auth_reply(RELAY, token(&job), None, NOW + 5);
        assert!(lib.declined.is_empty());
        assert!(!frames(&mut lib).iter().any(|f| f[0] == "AUTH"));
    }
}

#[test]
fn declined_auth_answers_current_and_later_writes_before_the_scheduler_retires_them() {
    let mut lib = start();
    let key = generate_secret_key();
    for n in 0..2 {
        let now = NOW + 5 + n * 10;
        let event = finalize_event(
            &EventTemplate {
                pubkey: None,
                created_at: n,
                kind: 1,
                tags: vec![],
                content: "post".into(),
            },
            &key,
        )
        .expect("signed");
        if n == 0 {
            lib.enable_auth(&event.pubkey, now).expect("auth");
            lib.message(RELAY, r#"["AUTH","challenge"]"#, now);
        }
        lib.publish("p".into(), json!(event), 30_000, now + 1)
            .expect("publish");
        let sent = frames(&mut lib)
            .into_iter()
            .find(|f| f[0] == "EVENT")
            .expect("event");
        lib.frame_sent(RELAY, &sent.to_string(), true);
        lib.message(
            RELAY,
            &json!(["OK", event.id, false, "auth-required: write"]).to_string(),
            now + 2,
        );
        if n == 0 {
            let job = lib.output().pop().expect("signer");
            lib.auth_reply(RELAY, token(&job), None, now + 3);
        }
        let answer = json!({"url":RELAY,"ok":false,"message":"authentication-declined"});
        assert_eq!(
            lib.output(),
            [
                json!({"t":"publish-relay","req":"p","result":answer}),
                json!({"t":"published","req":"p","result":{"id":event.id,"relays":[answer]}}),
            ]
        );
    }
}
