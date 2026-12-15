#![allow(clippy::expect_used, clippy::panic)]
mod engine_review_support;
#[path = "list_reads/support.rs"]
mod list_reads;
use engine_review_support::*;
use lava89_core::engine::{
    Engine,
    accounts::Accounts,
    network::Effect,
    protocol::{Action, Input, Query, Source},
    wire::RelayConfig,
};
use lava89_protocol as p;
use serde_json::json;

#[test]
fn first_lists_require_successful_untruncated_owner_lookup() {
    for response in ["EOSE", "CLOSED", "pending", "full", "verifying", "metadata"] {
        let mut accounts = Accounts::default();
        accounts.add("create", None).expect("create");
        let key = accounts.active.clone().expect("active");
        let own = |kind, created_at, tags| {
            let event = p::UnsignedNostrEvent {
                pubkey: key.clone(),
                kind,
                created_at,
                tags,
                content: if kind == 0 { "{}" } else { "" }.into(),
            };
            accounts.sign(&event).expect("sign").expect("local")
        };
        let mut e = Engine::new();
        let req = list_reads::owner_lookup(&mut e, RELAY, &key);
        if matches!(response, "full" | "metadata") {
            for at in 0..if response == "full" { 7 } else { 1 } {
                let event = own(0, at, vec![]);
                e.network
                    .message(RELAY, &json!(["EVENT", req[1], event]).to_string(), 2);
                e.store.insert(event, None);
            }
        }
        if response != "pending" {
            let frame = if response == "CLOSED" {
                json!(["CLOSED", req[1], "blocked"])
            } else {
                json!(["EOSE", req[1]])
            };
            e.network.message(RELAY, &frame.to_string(), 3);
        }
        e.network.verifying = response == "verifying";
        e.drain();
        let signs = matches!(response, "EOSE" | "metadata");
        let actions = [
            Action::Follow {
                pubkey: "a".repeat(64),
                value: true,
            },
            Action::Mute {
                kind: "person".into(),
                target: "a".repeat(64),
                value: true,
            },
            Action::Bookmark {
                id: "b".repeat(64),
                value: true,
            },
        ];
        let reqs: Vec<String> = actions.iter().map(|a| format!("{a:?}")).collect();
        // The bookmark goes first: as before, no list-action read is in flight when it decides.
        for (req, action) in reqs.iter().zip(actions).rev() {
            let (req, account) = (req.clone(), key.clone());
            e.input(
                Input::Action {
                    req,
                    account,
                    action,
                },
                4,
            );
        }
        // The bookmark edit still decides at once from the owner lookup.
        let out = e.drain();
        let bookmark = list_reads::outputs_for(&out, &reqs[2]);
        assert_eq!(
            list_reads::sign_request(&bookmark).is_some(),
            signs,
            "{response}"
        );
        if !signs {
            assert_eq!(list_reads::refusal(&bookmark), Some("list-not-loaded"));
        }
        // Follow and mute edits wait for their own read of the list, which gets the answer the owner lookup got.
        // A truncated owner lookup leaves the read unanswered, as does a pending one. While verifying, the
        // account's lists arrive through the verification queue, and the edits must build on them.
        let tag = vec!["p".to_string(), "c".repeat(64)];
        let held = [3, 10000].map(|kind| own(kind, 1, vec![tag.clone()]));
        let mut asked = 0;
        let at = list_reads::each_read(&mut e, 5, |e, relay, req, at| {
            asked += 1;
            match response {
                "EOSE" | "metadata" => list_reads::answer(e, relay, req, &[], at),
                "verifying" => list_reads::answer(e, relay, req, &[&held[0], &held[1]], at),
                "CLOSED" => {
                    let closed = json!(["CLOSED", req[1], "blocked"]).to_string();
                    e.network.message(relay, &closed, at);
                }
                _ => {}
            }
        });
        assert!(asked > 0, "{response}: the edits read their lists");
        e.tick(at);
        let mut out = [out, e.drain()].concat();
        if !matches!(response, "EOSE" | "metadata" | "verifying") {
            assert!(
                reqs[..2]
                    .iter()
                    .all(|r| list_reads::outputs_for(&out, r).is_empty()),
                "{response}: waits for the deadline: {out:?}"
            );
            e.tick(4 + 20_000);
            out = e.drain();
        }
        for req in &reqs[..2] {
            let edit = list_reads::outputs_for(&out, req);
            let draft = list_reads::sign_request(&edit);
            match response {
                "EOSE" | "metadata" => assert!(draft.is_some(), "{response}: {out:?}"),
                "verifying" => assert!(
                    draft.is_some_and(|d| d.tags.contains(&tag)),
                    "an event still verifying is no evidence of an empty list: {out:?}"
                ),
                _ => assert!(
                    draft.is_none() && list_reads::refusal(&edit) == Some("list-not-loaded"),
                    "{response}: {out:?}"
                ),
            }
        }
    }
}

#[test]
fn search_uses_two_best_eligible_relays() {
    let mut e = Engine::new();
    let configs: Vec<_> = (0..6)
        .map(|i| RelayConfig {
            url: format!("wss://r{i}.test/"),
            read: i != 2,
            write: i != 2,
            search: i >= 2,
        })
        .collect();
    e.configure_relays(configs.clone(), 0).expect("configure");
    let q = Query {
        source: Source::Search,
        target: Some("hello".into()),
        ..Default::default()
    };
    open(&mut e, q);
    e.network.drain_effects();
    for c in &configs {
        e.network.connected(&c.url, 1);
    }
    let routes: Vec<_> = e
        .network
        .drain_effects()
        .into_iter()
        .filter_map(|f| match f {
            Effect::Send(url, s) if s.contains("\"search\":\"hello\"") => Some(url),
            _ => None,
        })
        .collect();
    assert_eq!(routes, vec![configs[2].url.clone(), configs[3].url.clone()]);
}

#[test]
fn signer_replacement_drops_bunker_credentials_and_survives_restore() {
    let secret = p::generate_secret_key();
    let key = p::public_key_from_secret(&secret).expect("pubkey");
    let nsec = p::encode_nsec(&p::bytes_to_hex(secret.as_bytes())).expect("nsec");
    for how in ["key", "extension"] {
        let mut a = Accounts::default();
        let (remote, _) =
            p::remote::Remote::parse(&format!("bunker://{key}?relay=wss://local.test"))
                .expect("remote");
        a.add_remote(key.clone(), remote).expect("add remote");
        a.add(how, Some(if how == "key" { &nsec } else { &key }))
            .expect("replace");
        let restored: Accounts =
            serde_json::from_str(&serde_json::to_string(&a).expect("persist")).expect("restore");
        assert!(restored.remote(&key).is_none());
        let signed = restored
            .sign(&p::UnsignedNostrEvent {
                pubkey: key.clone(),
                created_at: 1,
                kind: 1,
                tags: vec![],
                content: "test".into(),
            })
            .expect("selected signer");
        assert_eq!(signed.is_some(), how == "key");
    }
}

#[test]
fn evicted_owner_events_do_not_become_evidence_of_empty_lists() {
    let mut e = Engine::new();
    e.store = lava89_core::store::Store::with_caps(1, 1);
    let list = event(1, 3, "", vec![vec!["p".into(), "a".repeat(64)]]);
    let key = list.pubkey.clone();
    let req = list_reads::owner_lookup(&mut e, RELAY, &key);
    e.network
        .message(RELAY, &json!(["EVENT", req[1], list]).to_string(), 2);
    e.store.insert(list.clone(), None);
    e.network
        .message(RELAY, &json!(["EOSE", req[1]]).to_string(), 3);
    e.store.insert(event(4, 0, "{}", vec![]), None);
    assert!(e.store.replaceable(&key, 3).is_none());
    e.drain();
    let follow = |req: &str| Input::Action {
        req: req.into(),
        account: key.clone(),
        action: Action::Follow {
            pubkey: "b".repeat(64),
            value: true,
        },
    };
    e.input(follow("follow"), 5);
    // Unanswered, the edit's own read proves nothing either: it never builds a fresh list over the evicted one.
    list_reads::each_read(&mut e, 5, |_, _, _, _| {});
    let out = e.drain();
    assert!(list_reads::sign_request(&out).is_none() && list_reads::refusal(&out).is_none());
    e.tick(5 + 20_000);
    assert_eq!(list_reads::refusal(&e.drain()), Some("list-not-loaded"));
    // Answered with the list, the read is still no evidence of absence: the store cannot keep the list, so the
    // edit is refused rather than built on an empty list.
    let at = 5 + 20_001;
    e.input(follow("again"), at);
    let out = list_reads::settle(&mut e, &[&list], at);
    assert!(list_reads::sign_request(&out).is_none(), "{out:?}");
    assert_eq!(
        list_reads::refusal(&out),
        Some("list-not-loaded"),
        "{out:?}"
    );
    assert!(e.store.replaceable(&key, 3).is_none());
}
