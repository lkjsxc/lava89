use super::*;

fn document(url: &str, body: Value) -> HttpResponse {
    HttpResponse {
        status: 200,
        final_url: url.into(),
        body: body.to_string(),
    }
}

fn resolve(engine: &Engine, target: Value, response: Result<HttpResponse, Error>) -> Value {
    let mut jobs = Checks::default();
    let get = pending(&mut jobs, engine, 1, "rpc", target, 100_000);
    let state = wire_state(
        jobs.finish(&get, response, Some(&key(1)), engine, 100_010)
            .unwrap(),
    );
    assert_eq!(state["terminal"], true);
    assert_eq!(state["sequence"], 2);
    state["outcome"].clone()
}

fn invalid_documents(engine: &Engine, target: Value, response: &HttpResponse, field: &str) {
    for (bad, reason) in [
        (
            HttpResponse {
                status: 404,
                ..response.clone()
            },
            "http-status",
        ),
        (
            HttpResponse {
                final_url: "https://other.test".into(),
                ..response.clone()
            },
            "invalid-document",
        ),
        (
            HttpResponse {
                body: " ".repeat(65537),
                ..response.clone()
            },
            "too-large",
        ),
    ] {
        let out = resolve(engine, target.clone(), Ok(bad));
        assert_eq!(out[field]["status"]["reason"]["k"], reason);
        if reason == "http-status" {
            assert_eq!(out[field]["status"]["reason"]["status"], 404);
        }
    }
}

#[test]
fn nip05_binds_an_exact_key_without_promoting_or_racing_profile_authority() {
    let mut engine = Engine::new();
    let url = "https://example.test/.well-known/nostr.json?name=alice";
    let response = document(url, json!({"names":{"alice":key(2)}}));
    let anonymous = json!({"k":"nip05","name":"alice@example.test"});
    let result = resolve(&engine, anonymous.clone(), Ok(response.clone()));
    assert_eq!(result["binding"]["mapping"], key(2));
    assert_eq!(result["binding"]["claim"], "unavailable");
    assert_eq!(
        cached(&engine, name())["binding"]["status"]["k"],
        "unavailable"
    );
    let profile = |at| event(2, 0, at, vec![], r#"{"nip05":"alice@EXAMPLE.test"}"#);
    engine.store.insert(profile(1), None);
    let result = resolve(&engine, name(), Ok(response.clone()));
    assert_eq!(result["binding"]["claim"], "matches-current-profile");
    assert_eq!(result["binding"]["status"]["k"], "fresh");
    assert!(!engine.store.nip05_verified(&key(2)));
    let mismatch = resolve(
        &engine,
        name(),
        Ok(document(url, json!({"names":{"alice":key(3)}}))),
    );
    assert_eq!(
        mismatch["binding"]["status"]["reason"]["k"],
        "mapping-mismatch"
    );
    assert!(mismatch["binding"]["mapping"].is_null());
    let missing = resolve(
        &engine,
        name(),
        Ok(document(url, json!({"names":{"bob":key(2)}}))),
    );
    assert_eq!(
        missing["binding"]["status"]["reason"]["k"],
        "invalid-document"
    );
    invalid_documents(&engine, name(), &response, "binding");
    assert!(
        engine
            .store
            .resolve_query_name("alice@example.test", response.clone())
    );
    let prior = cached(&engine, name());
    assert_eq!(prior["binding"]["status"]["k"], "cached-unaged");
    assert!(prior["binding"]["observedAtMs"].is_null());
    for (at, target) in [(2, name()), (3, anonymous)] {
        let mut jobs = Checks::default();
        let get = pending(&mut jobs, &engine, 1, "check", target, 100_000);
        assert_eq!(get.url, url);
        if at == 2 {
            engine.store.insert(profile(at), None);
        } else {
            engine
                .store
                .insert(event(1, 10000, at, vec![tag("p", &key(2))], ""), None);
        }
        let done = jobs
            .finish(&get, Ok(response.clone()), Some(&key(1)), &engine, 100_020)
            .unwrap();
        assert_eq!(wire_state(done)["outcome"], json!({"k":"restricted"}));
    }
    assert_eq!(
        local(&engine, 1, name(), "resolve-https"),
        json!({"k":"restricted"})
    );
    let mut expired = Engine::new();
    expired.store.insert(
        event(
            2,
            0,
            1,
            vec![tag("expiration", "100")],
            r#"{"nip05":"alice@example.test"}"#,
        ),
        Some("wss://relay.test"),
    );
    assert_eq!(
        local(&expired, 1, name(), "resolve-https"),
        json!({"k":"restricted"})
    );
    assert_eq!(
        resolve(
            &expired,
            json!({"k":"nip05","name":"alice@example.test"}),
            Ok(response)
        ),
        json!({"k":"restricted"})
    );
}

#[test]
fn lnurl_pay_and_zap_are_independent_and_never_create_provider_authority() {
    let mut engine = Engine::new();
    let url = "https://example.test/.well-known/lnurlp/alice";
    let body = json!({"tag":"payRequest","minSendable":1,"maxSendable":99,
        "callback":"https://pay.test/never-call",
        "metadata":json!([["text/plain","test"],["text/identifier","alice@example.test"]]).to_string()});
    let pay = |value| resolve(&engine, lightning(), Ok(document(url, value)))["pay"].clone();
    let plain = pay(body.clone());
    assert_eq!(plain["pay"], "yes");
    assert_eq!(plain["zap"], "no");
    assert!(!plain.to_string().contains("never-call"));
    let mut zap = body.clone();
    zap["allowsNostr"] = json!(true);
    zap["nostrPubkey"] = json!(key(3));
    let result = pay(zap.clone());
    assert_eq!(result["zap"], "yes");
    assert_eq!(result["nostrPubkey"], key(3));
    let good = document(url, zap.clone());
    zap["nostrPubkey"] = json!("ff".repeat(32));
    let invalid = pay(zap);
    assert_eq!(invalid["zap"], "unknown");
    assert_eq!(invalid["status"]["reason"]["k"], "invalid-document");
    let mut bad = body.clone();
    bad["minSendable"] = json!(100);
    assert_eq!(pay(bad)["status"]["reason"]["k"], "invalid-document");
    invalid_documents(&engine, lightning(), &good, "pay");
    for (err, reason) in [
        (Error::Timeout, "timeout"),
        (Error::FetchBlockedOrNetwork, "fetch-blocked-or-network"),
    ] {
        assert_eq!(
            resolve(&engine, lightning(), Err(err))["pay"]["status"]["reason"]["k"],
            reason
        );
    }
    for address in [
        "a@127.0.0.1",
        "a@8.8.8.8",
        "a@box.local",
        "a@localhost",
        "..@example.test",
    ] {
        let target = json!({"k":"lightningAddress","address":address});
        assert_eq!(local(&engine, 1, target, "resolve-https")["k"], "rejected");
    }
    assert!(engine.zaps.providers.is_empty());
    assert!(engine.network.drain_effects().is_empty());
    engine.store.insert(
        event(2, 0, 1, vec![], r#"{"lud16":"alice@example.test"}"#),
        None,
    );
    let binding = zaps::binding(&engine.store, &key(2)).unwrap();
    assert_eq!(
        zaps::provider(binding, &document(url, body), 99),
        Err(zaps::Failure::Unsupported)
    );
    let providers = &mut engine.zaps.providers;
    let work = providers.sync(&engine.store, &[key(2)], 98).unwrap();
    assert!(providers.complete(&engine.store, &work.fetch[0], Ok(good), 99));
    assert_eq!(
        local(&engine, 1, lightning(), "resolve-https")["pay"]["observedAtMs"],
        99_000
    );
    engine.store.insert(event(2, 0, 2, vec![], "{}"), None);
    assert_eq!(
        cached(&engine, lightning())["pay"]["status"]["k"],
        "unavailable"
    );
}
