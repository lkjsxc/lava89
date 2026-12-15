#![allow(clippy::expect_used)]
//! A list event from an account with no verified relay list goes to that author's own configured routes, else
//! the account-independent defaults, never to the routes of whichever account is active now (review of Post 258300).
#[path = "list_reads/support.rs"]
mod list_reads;
use lava89_core::engine::{
    Engine,
    protocol::{Action, Input, Output},
    wire::RelayConfig,
};
use lava89_protocol::{EventTemplate, NostrEvent, finalize_event, parse_secret_key_hex};
fn event(seed: u8, kind: u64, tags: Vec<Vec<String>>) -> NostrEvent {
    finalize_event(
        &EventTemplate {
            pubkey: None,
            created_at: 1,
            kind,
            tags,
            content: String::new(),
        },
        &parse_secret_key_hex(&format!("{seed:02x}").repeat(32)).expect("fixture"),
    )
    .expect("event")
}
fn publish(e: &mut Engine, action: Action, at: u64) -> String {
    let owner = event(1, 1, vec![]).pubkey;
    // A follow or mute edit builds only once its read of the list was answered; the relays hold the cached copy.
    let reads = matches!(action, Action::Follow { .. } | Action::Mute { .. });
    e.input(
        Input::Action {
            req: at.to_string(),
            account: owner.clone(),
            action,
        },
        at,
    );
    let (out, settled) = if reads {
        (
            list_reads::settle_held(e, &owner, at),
            at + list_reads::SETTLED_MS,
        )
    } else {
        (e.drain(), at)
    };
    let unsigned = out
        .into_iter()
        .find_map(|o| match o {
            Output::Sign { event, .. } => Some(event),
            _ => None,
        })
        .expect("sign");
    let event = finalize_event(
        &EventTemplate {
            pubkey: Some(unsigned.pubkey),
            created_at: unsigned.created_at,
            kind: unsigned.kind,
            tags: unsigned.tags,
            content: unsigned.content,
        },
        &parse_secret_key_hex(&"01".repeat(32)).expect("fixture"),
    )
    .expect("signed");
    let id = event.id.clone();
    e.input(
        Input::Signed {
            req: at.to_string(),
            event: Some(event),
            error: None,
        },
        settled + 1,
    );
    id
}
fn write(url: &str) -> RelayConfig {
    RelayConfig {
        url: url.into(),
        read: true,
        write: true,
        search: false,
    }
}
#[test]
fn inactive_author_follow_does_not_take_the_active_accounts_write_relays() {
    for own in [None, Some("wss://a-own.test/")] {
        let mut e = Engine::new();
        let a = event(1, 1, vec![]).pubkey;
        let b = event(2, 1, vec![]).pubkey;
        e.configure_note_routes(None, None, None, Some(vec!["wss://bootstrap.test/".into()]));
        if let Some(url) = own {
            e.configure_note_routes(Some(a), Some(vec![write(url)]), None, None);
        }
        // B is in use: its configured relays carry the write flags the active projection hands out.
        e.configure_note_routes(
            Some(b),
            Some(vec![write("wss://b-write.test/")]),
            None,
            None,
        );
        e.configure_relays(vec![write("wss://b-write.test/")], 0)
            .expect("config");
        e.store.insert(event(1, 3, vec![]), None);
        publish(
            &mut e,
            Action::Follow {
                pubkey: "c".repeat(64),
                value: true,
            },
            100000,
        );
        let stats = e.network.recent_publications();
        let ds = stats[0]["deliveries"].as_array().expect("deliveries");
        assert!(
            !ds.iter().any(|d| d["url"] == "wss://b-write.test/"),
            "{ds:?}"
        );
        let want = own.unwrap_or("wss://bootstrap.test/");
        assert!(ds.iter().any(|d| d["url"] == want), "{ds:?}");
    }
}
