#![allow(clippy::expect_used)]
//! A signature that arrives after its account was removed is refused, for every kind (review of Post 258300:
//! an extension kind-3 reply could still be stored and published after the account was removed).
#[path = "list_reads/support.rs"]
mod list_reads;
#[path = "cache_context/support.rs"]
mod support;
use lava89_core::engine::{
    Engine,
    protocol::{Action, Input, Output},
};
use lava89_protocol::{EventTemplate, finalize_event, generate_secret_key};

#[test]
fn removing_an_account_refuses_its_outstanding_list_signature() {
    let key = generate_secret_key();
    let target = "a".repeat(64);
    for (kind, action) in [
        (
            3,
            Action::Follow {
                pubkey: target.clone(),
                value: true,
            },
        ),
        (
            10000,
            Action::Mute {
                kind: "person".into(),
                target: target.clone(),
                value: true,
            },
        ),
    ] {
        let mut engine = Engine::new();
        let previous = support::event(&key, kind, 100, "", vec![]);
        let account = previous.pubkey.clone();
        engine.store.insert(previous.clone(), None);
        list_reads::configure(&mut engine, "wss://list.test/", 49999);
        engine.input(
            Input::Action {
                req: "edit".into(),
                account: account.clone(),
                action,
            },
            50000,
        );
        // The edit builds once its read is answered; the relay holds the same list.
        let unsigned = list_reads::settle(&mut engine, &[&previous], 50000)
            .into_iter()
            .find_map(|output| match output {
                Output::Sign { event, .. } => Some(event),
                _ => None,
            })
            .expect("edit reaches the signer");
        engine.forget_signed_notes(&account);
        assert!(engine.drain().iter().any(|output| matches!(
            output,
            Output::Error { req: Some(req), code } if req == "edit" && code == "signed-out"
        )));
        let signed = finalize_event(
            &EventTemplate {
                pubkey: Some(unsigned.pubkey),
                created_at: unsigned.created_at,
                kind: unsigned.kind,
                tags: unsigned.tags,
                content: unsigned.content,
            },
            &key,
        )
        .expect("signed");
        engine.input(
            Input::Signed {
                req: "edit".into(),
                event: Some(signed),
                error: None,
            },
            50001 + list_reads::SETTLED_MS,
        );
        engine.drain();
        let head = engine.store.replaceable(&account, kind).expect("list");
        assert_eq!(
            head.created_at, 100,
            "kind {kind}: the late signature was not kept"
        );
    }
}
